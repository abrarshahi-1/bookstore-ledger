import {
  ensureBookStockSchema,
  ensurePurchaseOrderSchema,
  ensureSellerFinanceSchema,
  json,
  requireAuth,
} from '../../lib/auth.js';
import {
  addDaysISO,
  enrichPurchaseOrderInvoice,
  getSellersFinancialMap,
  todayISO,
} from '../../lib/finance.js';
import { sendPurchaseOrderEmails } from '../../lib/email.js';

const ALLOWED_PUBLISHER = 'ibn al-arabi foundation';
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatMonthLabelFromDate(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (m) {
    const year = Number(m[1]);
    const monthIdx = Number(m[2]) - 1;
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${MONTH_NAMES[monthIdx]} ${year}`;
    }
  }
  return new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

async function fetchSingleOrder(db, orderId) {
  const order = await db
    .prepare(
      `SELECT
         po.id, po.invoice_no, po.seller_id, po.order_date, po.due_date, po.status,
         po.total_weight_kg, po.rate_per_kg, po.delivery_charges,
         po.grand_total, po.notes, po.linked_record_id, po.created_at,
         s.name AS seller_name, s.urdu_name AS seller_urdu_name,
         s.city AS seller_city, s.phone AS seller_phone,
         s.email AS seller_email, s.address AS seller_address
       FROM purchase_orders po
       JOIN sellers s ON s.id = po.seller_id
       WHERE po.id = ?`
    )
    .bind(orderId)
    .first();

  if (!order) return null;

  const [{ results: items }, paidRow] = await Promise.all([
    db
      .prepare(
        `SELECT
           poi.id, poi.order_id, poi.book_id, poi.quantity,
           poi.unit_price, poi.discount_percent, poi.discounted_price, poi.line_total,
           b.title, b.publisher, b.language, b.stock, b.weight_grams
         FROM purchase_order_items poi
         JOIN books b ON b.id = poi.book_id
         WHERE poi.order_id = ?
         ORDER BY poi.id ASC`
      )
      .bind(orderId)
      .all(),
    db
      .prepare(`SELECT COALESCE(SUM(amount), 0) AS paid FROM seller_payments WHERE order_id = ?`)
      .bind(orderId)
      .first(),
  ]);

  return {
    order: enrichPurchaseOrderInvoice(order, paidRow?.paid || 0),
    items: items || [],
  };
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await Promise.all([
      ensureBookStockSchema(env.DB),
      ensurePurchaseOrderSchema(env.DB),
      ensureSellerFinanceSchema(env.DB),
    ]);

    const url = new URL(request.url);
    const idParam = url.searchParams.get('id');

    if (idParam !== null) {
      const id = Number(idParam);
      if (!Number.isInteger(id) || id <= 0) {
        return json({ error: 'Valid purchase order ID is required.' }, 400);
      }
      const data = await fetchSingleOrder(env.DB, id);
      if (!data) {
        return json({ error: 'Purchase order not found.' }, 404);
      }
      if (
        auth.user.role === 'seller' &&
        Number(data.order.seller_id) !== Number(auth.user.seller_id)
      ) {
        return json({ error: 'Access denied. You can only view your own purchase orders.' }, 403);
      }
      return json(data);
    }

    const clauses = [];
    const params = [];

    if (auth.user.role === 'seller') {
      if (url.searchParams.has('seller_id')) {
        const paramId = Number(url.searchParams.get('seller_id'));
        if (paramId !== Number(auth.user.seller_id)) {
          return json({ error: 'Access denied. You can only view your own purchase orders.' }, 403);
        }
      }
      clauses.push('po.seller_id = ?');
      params.push(Number(auth.user.seller_id));
    } else {
      const sellerIdParam = url.searchParams.get('seller_id');
      if (sellerIdParam && Number(sellerIdParam) > 0) {
        clauses.push('po.seller_id = ?');
        params.push(Number(sellerIdParam));
      }
    }

    const statusParam = (url.searchParams.get('status') || '').trim();
    if (statusParam && ['Pending', 'Approved', 'Cancelled'].includes(statusParam)) {
      clauses.push('po.status = ?');
      params.push(statusParam);
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

    const [{ results }, payAgg] = await Promise.all([
      env.DB.prepare(
        `SELECT
           po.id, po.invoice_no, po.seller_id, po.order_date, po.due_date, po.status,
           po.total_weight_kg, po.rate_per_kg, po.delivery_charges,
           po.grand_total, po.notes, po.linked_record_id, po.created_at,
           s.name AS seller_name, s.urdu_name AS seller_urdu_name, s.city AS seller_city,
           COALESCE(agg.total_quantity, 0) AS total_quantity,
           COALESCE(agg.item_count, 0) AS item_count
         FROM purchase_orders po
         JOIN sellers s ON s.id = po.seller_id
         LEFT JOIN (
           SELECT order_id, SUM(quantity) AS total_quantity, COUNT(*) AS item_count
           FROM purchase_order_items
           GROUP BY order_id
         ) agg ON agg.order_id = po.id
         ${whereSql}
         ORDER BY po.order_date DESC, po.id DESC`
      )
        .bind(...params)
        .all(),
      env.DB.prepare(
        `SELECT order_id, SUM(amount) AS paid
         FROM seller_payments
         WHERE order_id IS NOT NULL
         GROUP BY order_id`
      ).all(),
    ]);

    const paidMap = new Map(
      (payAgg.results || []).map((r) => [Number(r.order_id), Number(r.paid || 0)])
    );
    const today = todayISO();
    const orders = (results || []).map((o) =>
      enrichPurchaseOrderInvoice(o, paidMap.get(Number(o.id)) || 0, today)
    );

    return json({ orders });
  } catch (err) {
    return json({ error: 'Failed to load purchase orders', details: err.message }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await Promise.all([
      ensureBookStockSchema(env.DB),
      ensurePurchaseOrderSchema(env.DB),
      ensureSellerFinanceSchema(env.DB),
    ]);

    const body = await request.json();
    if (
      auth.user.role === 'seller' &&
      body.seller_id !== undefined &&
      body.seller_id !== null &&
      body.seller_id !== '' &&
      Number(body.seller_id) !== Number(auth.user.seller_id)
    ) {
      return json({ error: 'Access denied. Cannot submit orders for another seller.' }, 403);
    }
    const sellerId =
      auth.user.role === 'seller' ? Number(auth.user.seller_id) : Number(body.seller_id);
    const invoiceNo = String(body.invoice_no || '').trim();
    const orderDate = String(body.order_date || todayISO()).trim() || todayISO();
    const dueDate = String(body.due_date || addDaysISO(orderDate, 90)).trim() || addDaysISO(orderDate, 90);
    const notes = String(body.notes || '').trim();
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (!Number.isInteger(sellerId) || sellerId <= 0) {
      return json({ error: 'Please select a valid seller.' }, 400);
    }
    if (!invoiceNo || invoiceNo.length > 60) {
      return json({ error: 'Invoice No is required (up to 60 characters).' }, 400);
    }
    if (!rawItems.length) {
      return json({ error: 'Add at least one Ibn al-Arabi Foundation book to the order.' }, 400);
    }

    const seller = await env.DB.prepare(
      'SELECT id, name, default_discount, credit_limit, enforce_credit_limit FROM sellers WHERE id = ?'
    )
      .bind(sellerId)
      .first();
    if (!seller) {
      return json({ error: 'Seller not found.' }, 404);
    }

    if (auth.user.role === 'seller' && seller.enforce_credit_limit === 1) {
      const finMap = await getSellersFinancialMap(env.DB, sellerId);
      const fin = finMap.get(sellerId);
      const limit = Number(seller.credit_limit ?? 50000);
      if (fin && fin.balance_due > limit) {
        return json(
          {
            error: `Account balance (Rs ${fin.balance_due.toLocaleString('en-PK')}) exceeds the Rs ${limit.toLocaleString('en-PK')} limit. Please clear dues before creating a new purchase order.`,
          },
          403
        );
      }
    }

    const duplicate = await env.DB.prepare(
      `SELECT id FROM purchase_orders
       WHERE seller_id = ? AND LOWER(invoice_no) = LOWER(?) AND status != 'Cancelled'`
    )
      .bind(sellerId, invoiceNo)
      .first();
    if (duplicate) {
      return json({ error: `Invoice No "${invoiceNo}" already exists for this seller.` }, 409);
    }

    const pubRow = await env.DB.prepare(
      `SELECT default_discount FROM publishers WHERE LOWER(TRIM(name)) = ?`
    )
      .bind(ALLOWED_PUBLISHER)
      .first();

    const rawPubDisc =
      pubRow && pubRow.default_discount !== null && pubRow.default_discount !== undefined
        ? Number(pubRow.default_discount)
        : Number(seller.default_discount ?? 40);
    const discountPercent = Number.isFinite(rawPubDisc)
      ? Math.min(100, Math.max(0, rawPubDisc))
      : 40;

    const qtyByBook = new Map();
    for (const raw of rawItems) {
      const bookId = Number(raw.book_id);
      const qty = Math.round(Number(raw.quantity ?? raw.copies));
      if (!Number.isInteger(bookId) || bookId <= 0) {
        return json({ error: 'Every order line must reference a valid book.' }, 400);
      }
      if (!Number.isFinite(qty) || qty < 1) {
        return json({ error: 'Quantity must be at least 1 for every book.' }, 400);
      }
      qtyByBook.set(bookId, (qtyByBook.get(bookId) || 0) + qty);
    }

    const bookIds = Array.from(qtyByBook.keys());
    const placeholders = bookIds.map(() => '?').join(', ');
    const { results: bookRows } = await env.DB.prepare(
      `SELECT id, title, publisher, retail_price, stock, weight_grams, is_active
       FROM books
       WHERE id IN (${placeholders})`
    )
      .bind(...bookIds)
      .all();

    const bookMap = new Map((bookRows || []).map((b) => [Number(b.id), b]));
    const computedItems = [];
    let computedWeightGrams = 0;

    for (const [bookId, quantity] of qtyByBook.entries()) {
      const book = bookMap.get(bookId);
      if (!book || book.is_active !== 1) {
        return json({ error: `Book #${bookId} is not available in the active catalog.` }, 400);
      }
      if (String(book.publisher || '').trim().toLowerCase() !== ALLOWED_PUBLISHER) {
        return json(
          {
            error: `"${book.title}" belongs to "${book.publisher || 'Unknown'}". Only Ibn al-Arabi Foundation books can be ordered.`,
          },
          400
        );
      }

      const stock = Math.max(0, Number(book.stock || 0));
      const maxAllowed = Math.floor(stock * 0.5);
      if (quantity > maxAllowed) {
        return json(
          {
            error:
              maxAllowed < 1
                ? `"${book.title}" has stock of ${stock}, so it cannot be ordered (max 50% of available stock per purchase order).`
                : `"${book.title}" has stock of ${stock}. Maximum ${maxAllowed} copies (50% of stock) can be ordered per purchase order.`,
          },
          400
        );
      }

      const unitPrice = Math.max(0, Math.round(Number(book.retail_price) || 0));
      const discountedPrice = Math.round(unitPrice * (1 - discountPercent / 100));
      const lineTotal = discountedPrice * quantity;
      computedWeightGrams += Math.max(0, Number(book.weight_grams || 0)) * quantity;
      computedItems.push({
        book_id: bookId,
        quantity,
        unit_price: unitPrice,
        discount_percent: discountPercent,
        discounted_price: discountedPrice,
        line_total: lineTotal,
      });
    }

    const computedWeightKg = Math.round((computedWeightGrams / 1000) * 1000) / 1000;
    const rawWeightKg = Number(body.total_weight_kg);
    const totalWeightKg =
      body.total_weight_kg !== undefined &&
      body.total_weight_kg !== null &&
      body.total_weight_kg !== '' &&
      Number.isFinite(rawWeightKg) &&
      rawWeightKg >= 0
        ? Math.round(rawWeightKg * 1000) / 1000
        : computedWeightKg;

    const rawRate = Number(body.rate_per_kg);
    const ratePerKg =
      Number.isFinite(rawRate) && rawRate > 0 ? Math.round(rawRate * 100) / 100 : 120;

    const rawDelivery = Number(body.delivery_charges);
    const computedTieredDelivery =
      totalWeightKg <= 0
        ? 0
        : totalWeightKg <= 1
          ? 290
          : Math.round(290 + (totalWeightKg - 1) * ratePerKg);
    const deliveryCharges =
      body.delivery_charges !== undefined &&
      body.delivery_charges !== null &&
      body.delivery_charges !== '' &&
      Number.isFinite(rawDelivery) &&
      rawDelivery >= 0
        ? Math.round(rawDelivery)
        : computedTieredDelivery;

    const booksSubtotal = computedItems.reduce((sum, item) => sum + item.line_total, 0);
    const grandTotal = booksSubtotal + deliveryCharges;

    const insertOrder = await env.DB.prepare(
      `INSERT INTO purchase_orders (invoice_no, seller_id, order_date, due_date, status, total_weight_kg, rate_per_kg, delivery_charges, grand_total, notes)
       VALUES (?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?)`
    )
      .bind(
        invoiceNo,
        sellerId,
        orderDate,
        dueDate,
        totalWeightKg,
        ratePerKg,
        deliveryCharges,
        grandTotal,
        notes
      )
      .run();

    const orderId = insertOrder.meta.last_row_id;

    try {
      const itemStmts = computedItems.map((item) =>
        env.DB.prepare(
          `INSERT INTO purchase_order_items
           (order_id, book_id, quantity, unit_price, discount_percent, discounted_price, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          orderId,
          item.book_id,
          item.quantity,
          item.unit_price,
          item.discount_percent,
          item.discounted_price,
          item.line_total
        )
      );
      await env.DB.batch(itemStmts);
    } catch (itemErr) {
      await env.DB.prepare('DELETE FROM purchase_orders WHERE id = ?').bind(orderId).run();
      throw itemErr;
    }

    const created = await fetchSingleOrder(env.DB, orderId);
    const emailNotification = await sendPurchaseOrderEmails(env, {
      event: 'submitted',
      order: created.order,
      items: created.items,
    });
    return json({ ...created, created: true, email_notification: emailNotification }, 201);
  } catch (err) {
    return json({ error: 'Failed to submit purchase order', details: err.message }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await Promise.all([
      ensureBookStockSchema(env.DB),
      ensurePurchaseOrderSchema(env.DB),
      ensureSellerFinanceSchema(env.DB),
    ]);

    const body = await request.json();
    const id = Number(body.id);
    const action = String(body.action || '').trim().toLowerCase();

    if (!Number.isInteger(id) || id <= 0) {
      return json({ error: 'Valid purchase order ID is required.' }, 400);
    }
    if (!['approve', 'cancel'].includes(action)) {
      return json({ error: 'Action must be "approve" or "cancel".' }, 400);
    }

    const existing = await fetchSingleOrder(env.DB, id);
    if (!existing) {
      return json({ error: 'Purchase order not found.' }, 404);
    }
    const { order, items } = existing;

    if (action === 'cancel') {
      if (
        auth.user.role === 'seller' &&
        Number(order.seller_id) !== Number(auth.user.seller_id)
      ) {
        return json({ error: 'Access denied.' }, 403);
      }
      if (order.status !== 'Pending') {
        return json({ error: `Cannot cancel an order that is already ${order.status}.` }, 400);
      }

      await env.DB.prepare(`UPDATE purchase_orders SET status = 'Cancelled' WHERE id = ?`)
        .bind(id)
        .run();

      const updated = await fetchSingleOrder(env.DB, id);
      const emailNotification = await sendPurchaseOrderEmails(env, {
        event: 'cancelled',
        order: updated.order,
        items: updated.items,
      });
      return json({ ...updated, cancelled: true, email_notification: emailNotification });
    }

    if (auth.user.role !== 'admin') {
      return json({ error: 'Admin access required to approve purchase orders.' }, 403);
    }
    if (order.status !== 'Pending') {
      return json({ error: `Cannot approve an order that is already ${order.status}.` }, 400);
    }
    if (!items.length) {
      return json({ error: 'Purchase order has no items.' }, 400);
    }

    const monthLabel = formatMonthLabelFromDate(order.order_date);
    const recordNotes = order.notes
      ? `Purchase Order Invoice #${order.invoice_no} — ${order.notes}`
      : `Purchase Order Invoice #${order.invoice_no}`;

    const recInsert = await env.DB.prepare(
      `INSERT INTO monthly_records (seller_id, month_label, record_date, record_type, grand_total, notes)
       VALUES (?, ?, ?, 'Sale', ?, ?)`
    )
      .bind(order.seller_id, monthLabel, order.order_date, order.grand_total, recordNotes)
      .run();

    const recordId = recInsert.meta.last_row_id;

    try {
      const deductByBook = new Map();
      for (const item of items) {
        deductByBook.set(
          item.book_id,
          (deductByBook.get(item.book_id) || 0) - Number(item.quantity || 0)
        );
      }

      const stmts = [
        ...items.map((item) =>
          env.DB.prepare(
            `INSERT INTO record_items
             (record_id, book_id, copies, item_date, unit_price, discount_percent, discounted_price, line_total)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            recordId,
            item.book_id,
            item.quantity,
            order.order_date,
            item.unit_price,
            item.discount_percent,
            item.discounted_price,
            item.line_total
          )
        ),
        ...Array.from(deductByBook.entries()).map(([bookId, delta]) =>
          env.DB.prepare('UPDATE books SET stock = stock + ? WHERE id = ?').bind(delta, bookId)
        ),
        env.DB.prepare(
          `UPDATE purchase_orders SET status = 'Approved', linked_record_id = ? WHERE id = ?`
        ).bind(recordId, id),
      ];

      await env.DB.batch(stmts);
    } catch (postErr) {
      await env.DB.prepare('DELETE FROM monthly_records WHERE id = ?').bind(recordId).run();
      throw postErr;
    }

    const updated = await fetchSingleOrder(env.DB, id);
    const emailNotification = await sendPurchaseOrderEmails(env, {
      event: 'approved',
      order: updated.order,
      items: updated.items,
    });
    return json({ ...updated, approved: true, email_notification: emailNotification });
  } catch (err) {
    return json({ error: 'Failed to update purchase order', details: err.message }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await Promise.all([
      ensureBookStockSchema(env.DB),
      ensurePurchaseOrderSchema(env.DB),
      ensureSellerFinanceSchema(env.DB),
    ]);

    const url = new URL(request.url);
    const id = Number(url.searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return json({ error: 'Valid purchase order ID is required.' }, 400);
    }

    const existing = await fetchSingleOrder(env.DB, id);
    if (!existing) {
      return json({ error: 'Purchase order not found.' }, 404);
    }
    const { order } = existing;

    if (auth.user.role === 'seller') {
      if (Number(order.seller_id) !== Number(auth.user.seller_id)) {
        return json({ error: 'Access denied.' }, 403);
      }
      if (order.status === 'Approved') {
        return json(
          { error: 'Approved purchase orders cannot be deleted by a seller. Contact Admin.' },
          403
        );
      }
    }

    const stmts = [
      env.DB.prepare('UPDATE seller_payments SET order_id = NULL WHERE order_id = ?').bind(id),
    ];

    // If approved and still linked to a Seller Khata record, restore stock once and remove that record
    if (order.status === 'Approved' && order.linked_record_id) {
      const linkedId = Number(order.linked_record_id);
      const { results: recItems } = await env.DB.prepare(
        'SELECT book_id, SUM(copies) AS copies FROM record_items WHERE record_id = ? GROUP BY book_id'
      )
        .bind(linkedId)
        .all();

      for (const row of recItems || []) {
        const copies = Number(row.copies || 0);
        if (copies > 0) {
          stmts.push(
            env.DB.prepare('UPDATE books SET stock = stock + ? WHERE id = ?').bind(
              copies,
              row.book_id
            )
          );
        }
      }
      stmts.push(
        env.DB.prepare('DELETE FROM record_items WHERE record_id = ?').bind(linkedId),
        env.DB.prepare('DELETE FROM monthly_records WHERE id = ?').bind(linkedId)
      );
    }

    stmts.push(
      env.DB.prepare('DELETE FROM purchase_order_items WHERE order_id = ?').bind(id),
      env.DB.prepare('DELETE FROM purchase_orders WHERE id = ?').bind(id)
    );

    await env.DB.batch(stmts);
    return json({ deleted: true, id });
  } catch (err) {
    return json({ error: 'Failed to delete purchase order', details: err.message }, 500);
  }
}
