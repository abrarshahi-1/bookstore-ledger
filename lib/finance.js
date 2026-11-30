export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysISO(isoDate, days = 90) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  const d = m
    ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
    : new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetweenISO(startIso, endIso) {
  const s = Date.parse(`${startIso}T00:00:00Z`);
  const e = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
  return Math.round((e - s) / 86400000);
}

/**
 * Computes invoice due status, paid amount, and balance due for a purchase order.
 */
export function enrichPurchaseOrderInvoice(order, paidAmount = 0, today = todayISO()) {
  const effectiveDueDate = order.due_date || addDaysISO(order.order_date, 90);
  const total = Math.max(0, Math.round(Number(order.grand_total) || 0));
  const paid = Math.max(0, Math.round(Number(paidAmount) || 0));
  const balanceDue = order.status === 'Approved' ? Math.max(0, total - paid) : 0;

  let invoiceStatus = order.status || 'Pending';
  let statusDetail = order.status || 'Pending';
  let dueDays = 0;

  if (order.status === 'Approved') {
    if (balanceDue === 0) {
      invoiceStatus = 'Paid';
      statusDetail = 'Paid';
    } else if (today > effectiveDueDate) {
      dueDays = daysBetweenISO(effectiveDueDate, today);
      invoiceStatus = 'Overdue';
      statusDetail = `Overdue by ${dueDays} day${dueDays === 1 ? '' : 's'}`;
    } else {
      dueDays = daysBetweenISO(today, effectiveDueDate);
      invoiceStatus = paid > 0 ? 'Partial' : 'Sent';
      statusDetail = `Due in ${dueDays} day${dueDays === 1 ? '' : 's'}`;
    }
  }

  return {
    ...order,
    due_date: effectiveDueDate,
    paid_amount: paid,
    balance_due: balanceDue,
    invoice_status: invoiceStatus,
    status_detail: statusDetail,
    due_days: dueDays,
  };
}

/**
 * Computes full financial statement, invoices, payments, khata records, and running balance for one seller.
 */
export async function getSellerFinancialStatement(db, sellerId, fromDate = '', toDate = '') {
  const seller = await db
    .prepare(
      `SELECT id, name, urdu_name, city, default_discount, phone, email, address,
              opening_balance, credit_limit, enforce_credit_limit, created_at
       FROM sellers
       WHERE id = ?`
    )
    .bind(sellerId)
    .first();

  if (!seller) return null;

  const [poRes, payRes, recRes, topBooksRes] = await Promise.all([
    db
      .prepare(
        `SELECT po.id, po.invoice_no, po.seller_id, po.order_date, po.due_date, po.status,
                po.grand_total, po.notes, po.linked_record_id, po.created_at,
                COALESCE(agg.total_quantity, 0) AS total_quantity,
                COALESCE(agg.item_count, 0) AS item_count
         FROM purchase_orders po
         LEFT JOIN (
           SELECT order_id, SUM(quantity) AS total_quantity, COUNT(*) AS item_count
           FROM purchase_order_items
           GROUP BY order_id
         ) agg ON agg.order_id = po.id
         WHERE po.seller_id = ?
         ORDER BY po.order_date DESC, po.id DESC`
      )
      .bind(sellerId)
      .all(),
    db
      .prepare(
        `SELECT p.id, p.seller_id, p.order_id, p.receipt_no, p.payment_date, p.amount,
                p.payment_method, p.notes, p.created_at,
                po.invoice_no AS order_invoice_no
         FROM seller_payments p
         LEFT JOIN purchase_orders po ON po.id = p.order_id
         WHERE p.seller_id = ?
         ORDER BY p.payment_date DESC, p.id DESC`
      )
      .bind(sellerId)
      .all(),
    db
      .prepare(
        `SELECT r.id, r.seller_id, r.month_label, r.record_date, r.record_type,
                r.grand_total, r.notes, r.created_at,
                COALESCE(agg.total_copies, 0) AS total_copies,
                COALESCE(agg.line_count, 0) AS line_count
         FROM monthly_records r
         LEFT JOIN (
           SELECT record_id, SUM(copies) AS total_copies, COUNT(*) AS line_count
           FROM record_items
           GROUP BY record_id
         ) agg ON agg.record_id = r.id
         WHERE r.seller_id = ?
         ORDER BY r.record_date DESC, r.id DESC`
      )
      .bind(sellerId)
      .all(),
    db
      .prepare(
        `SELECT
           b.id AS book_id,
           b.title,
           b.publisher,
           b.language,
           SUM(src.copies) AS total_copies,
           SUM(src.net_value) AS net_value
         FROM (
           SELECT ri.book_id, ri.copies AS copies, ri.line_total AS net_value
           FROM record_items ri
           JOIN monthly_records mr ON mr.id = ri.record_id
           WHERE mr.seller_id = ?
           UNION ALL
           SELECT poi.book_id, poi.quantity AS copies, poi.line_total AS net_value
           FROM purchase_order_items poi
           JOIN purchase_orders po ON po.id = poi.order_id
           WHERE po.seller_id = ? AND po.status != 'Cancelled' AND po.linked_record_id IS NULL
         ) src
         JOIN books b ON b.id = src.book_id
         GROUP BY b.id
         ORDER BY total_copies DESC, net_value DESC
         LIMIT 5`
      )
      .bind(sellerId, sellerId)
      .all(),
  ]);

  const rawOrders = poRes.results || [];
  const payments = payRes.results || [];
  const khataRecords = recRes.results || [];
  const topBooks = topBooksRes.results || [];

  const paidByOrder = new Map();
  for (const pay of payments) {
    if (pay.order_id) {
      paidByOrder.set(pay.order_id, (paidByOrder.get(pay.order_id) || 0) + Number(pay.amount || 0));
    }
  }

  const today = todayISO();
  const invoices = rawOrders.map((po) =>
    enrichPurchaseOrderInvoice(po, paidByOrder.get(po.id) || 0, today)
  );

  const linkedRecordIds = new Set(
    rawOrders
      .filter((po) => po.status === 'Approved' && po.linked_record_id)
      .map((po) => Number(po.linked_record_id))
  );

  // Build chronological ledger events
  const events = [];

  for (const inv of invoices) {
    if (inv.status !== 'Approved') continue;
    events.push({
      date: inv.order_date,
      sort_order: 1,
      ref_kind: 'order',
      ref_id: inv.id,
      transaction_type: 'Invoice',
      reference_label: `PO #${inv.invoice_no}`,
      month_label: '',
      copies: Number(inv.total_quantity || 0),
      details: `${inv.invoice_no} — Due ${inv.due_date}${inv.notes ? ` (${inv.notes})` : ''}`,
      debit: Number(inv.grand_total || 0),
      credit: 0,
    });
  }

  for (const rec of khataRecords) {
    const isSale = String(rec.record_type || '').trim().toLowerCase() === 'sale';
    if (isSale) {
      if (linkedRecordIds.has(Number(rec.id))) continue; // Already included via Invoice
      events.push({
        date: rec.record_date,
        sort_order: 2,
        ref_kind: 'record',
        ref_id: rec.id,
        transaction_type: 'Direct Sale',
        reference_label: rec.month_label ? `Khata - ${rec.month_label} #${rec.id}` : `Khata #${rec.id}`,
        month_label: rec.month_label || '',
        copies: Number(rec.total_copies || 0),
        details: `Ledger #${rec.id} (${rec.month_label})${rec.notes ? ` — ${rec.notes}` : ''}`,
        debit: Number(rec.grand_total || 0),
        credit: 0,
      });
    } else {
      events.push({
        date: rec.record_date,
        sort_order: 3,
        ref_kind: 'record',
        ref_id: rec.id,
        transaction_type: 'Book Supply',
        reference_label: rec.month_label ? `Khata - ${rec.month_label} #${rec.id}` : `Khata #${rec.id}`,
        month_label: rec.month_label || '',
        copies: Number(rec.total_copies || 0),
        details: `Ledger #${rec.id} (${rec.month_label})${rec.notes ? ` — ${rec.notes}` : ''}`,
        debit: 0,
        credit: Number(rec.grand_total || 0),
      });
    }
  }

  for (const pay of payments) {
    const parts = [];
    if (pay.receipt_no) parts.push(`#${pay.receipt_no}`);
    if (pay.payment_method) parts.push(pay.payment_method);
    if (pay.order_invoice_no) parts.push(`for ${pay.order_invoice_no}`);
    if (pay.notes) parts.push(`— ${pay.notes}`);
    events.push({
      date: pay.payment_date,
      sort_order: 4,
      ref_kind: 'payment',
      ref_id: pay.id,
      transaction_type: 'Payment Received',
      reference_label: pay.receipt_no ? `Receipt #${pay.receipt_no}` : `Payment #${pay.id}`,
      month_label: '',
      copies: 0,
      details: parts.join(' '),
      debit: 0,
      credit: Number(pay.amount || 0),
    });
  }

  events.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
    return a.ref_id - b.ref_id;
  });

  const baseOpening = Number(seller.opening_balance || 0);
  let allTimeDebits = 0;
  let allTimeCredits = 0;
  for (const ev of events) {
    allTimeDebits += ev.debit;
    allTimeCredits += ev.credit;
  }
  const allTimeBalanceDue = baseOpening + allTimeDebits - allTimeCredits;

  // Date-range statement calculation
  const from = String(fromDate || '').trim();
  const to = String(toDate || '').trim();

  let periodOpening = baseOpening;
  let periodDebits = 0;
  let periodCredits = 0;
  let periodPayments = 0;
  let periodBookCredits = 0;

  const inRangeEvents = [];
  for (const ev of events) {
    if (from && ev.date < from) {
      periodOpening += ev.debit - ev.credit;
      continue;
    }
    if (to && ev.date > to) {
      continue;
    }
    periodDebits += ev.debit;
    periodCredits += ev.credit;
    if (ev.ref_kind === 'payment') periodPayments += ev.credit;
    if (ev.ref_kind === 'record' && ev.credit > 0) periodBookCredits += ev.credit;
    inRangeEvents.push(ev);
  }

  let running = periodOpening;
  const statementRows = [
    {
      date: from || (events[0]?.date || today),
      transaction_type: '***Opening Balance***',
      details: '',
      debit: periodOpening > 0 ? periodOpening : 0,
      credit: periodOpening < 0 ? Math.abs(periodOpening) : 0,
      balance: running,
      ref_kind: 'opening',
      ref_id: 0,
    },
  ];

  for (const ev of inRangeEvents) {
    running += ev.debit - ev.credit;
    statementRows.push({
      ...ev,
      balance: running,
    });
  }

  const creditLimit = Number(seller.credit_limit ?? 50000);

  return {
    seller,
    summary: {
      from_date: from,
      to_date: to,
      opening_balance: periodOpening,
      invoiced_amount: periodDebits,
      amount_received: periodCredits,
      payments_total: periodPayments,
      book_credits_total: periodBookCredits,
      balance_due: running,
      all_time_opening_balance: baseOpening,
      all_time_invoiced: allTimeDebits,
      all_time_received: allTimeCredits,
      all_time_balance_due: allTimeBalanceDue,
      unused_credits: allTimeBalanceDue < 0 ? Math.abs(allTimeBalanceDue) : 0,
      credit_limit: creditLimit,
      enforce_credit_limit: seller.enforce_credit_limit === 1,
      over_credit_limit: allTimeBalanceDue > creditLimit,
    },
    invoices,
    payments,
    khata_records: khataRecords,
    top_books: topBooks,
    statement_rows: statementRows,
  };
}

/**
 * Computes receivable balance map for all sellers (or one seller) in a single pass.
 */
export async function getSellersFinancialMap(db, sellerIdFilter = null) {
  const whereSeller = sellerIdFilter ? 'WHERE id = ?' : '';
  const whereChild = sellerIdFilter ? 'WHERE seller_id = ?' : '';
  const bindArgs = sellerIdFilter ? [sellerIdFilter] : [];

  const [sellerRes, poRes, payRes, recRes] = await Promise.all([
    db.prepare(`SELECT id, opening_balance, credit_limit, enforce_credit_limit FROM sellers ${whereSeller}`).bind(...bindArgs).all(),
    db.prepare(`SELECT id, seller_id, status, grand_total, linked_record_id FROM purchase_orders ${whereChild}`).bind(...bindArgs).all(),
    db.prepare(`SELECT seller_id, amount FROM seller_payments ${whereChild}`).bind(...bindArgs).all(),
    db.prepare(`SELECT id, seller_id, record_type, grand_total FROM monthly_records ${whereChild}`).bind(...bindArgs).all(),
  ]);

  const map = new Map();
  for (const s of sellerRes.results || []) {
    map.set(Number(s.id), {
      opening_balance: Number(s.opening_balance || 0),
      invoiced_amount: 0,
      payments_received: 0,
      khata_credits: 0,
      balance_due: Number(s.opening_balance || 0),
      unused_credits: 0,
      credit_limit: Number(s.credit_limit ?? 50000),
      enforce_credit_limit: s.enforce_credit_limit === 1,
    });
  }

  const linkedRecIds = new Set();
  for (const po of poRes.results || []) {
    if (po.status !== 'Approved') continue;
    if (po.linked_record_id) linkedRecIds.add(Number(po.linked_record_id));
    const entry = map.get(Number(po.seller_id));
    if (entry) entry.invoiced_amount += Number(po.grand_total || 0);
  }

  for (const pay of payRes.results || []) {
    const entry = map.get(Number(pay.seller_id));
    if (entry) entry.payments_received += Number(pay.amount || 0);
  }

  for (const rec of recRes.results || []) {
    const entry = map.get(Number(rec.seller_id));
    if (!entry) continue;
    const isSale = String(rec.record_type || '').trim().toLowerCase() === 'sale';
    if (isSale) {
      if (!linkedRecIds.has(Number(rec.id))) {
        entry.invoiced_amount += Number(rec.grand_total || 0);
      }
    } else {
      entry.khata_credits += Number(rec.grand_total || 0);
    }
  }

  for (const entry of map.values()) {
    entry.balance_due =
      entry.opening_balance +
      entry.invoiced_amount -
      entry.payments_received -
      entry.khata_credits;
    entry.unused_credits = entry.balance_due < 0 ? Math.abs(entry.balance_due) : 0;
    entry.over_credit_limit = entry.balance_due > entry.credit_limit;
  }

  return map;
}
