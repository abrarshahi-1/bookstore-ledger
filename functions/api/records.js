import { ensureBookStockSchema, requireAdmin, requireAuth } from '../../lib/auth.js';
import { sendMonthlySaleOrderEmails } from '../../lib/email.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

function computeLineItem(item, fallbackDate) {
  const bookId = Number(item.book_id);
  const copies = Math.max(1, Math.round(Number(item.copies) || 1));
  const unitPrice = Math.max(0, Math.round(Number(item.unit_price) || 0));
  const rawDiscount = Number(item.discount_percent);
  const discountPercent = Number.isFinite(rawDiscount)
    ? Math.min(100, Math.max(0, rawDiscount))
    : 0;
  const discountedPrice = Math.round(unitPrice * (1 - discountPercent / 100));
  const lineTotal = discountedPrice * copies;
  const itemDate = String(item.item_date || fallbackDate || '').trim();

  return {
    book_id: bookId,
    copies,
    item_date: itemDate,
    unit_price: unitPrice,
    discount_percent: discountPercent,
    discounted_price: discountedPrice,
    line_total: lineTotal,
  };
}

async function fetchSingleRecord(env, recordId) {
  const record = await env.DB.prepare(
    `SELECT
       r.id, r.seller_id, r.month_label, r.record_date, r.record_type,
       r.grand_total, r.notes, r.created_at,
       s.name AS seller_name, s.urdu_name AS seller_urdu_name,
       s.city AS seller_city, s.phone AS seller_phone,
       s.email AS seller_email,
       s.default_discount AS seller_default_discount
     FROM monthly_records r
     JOIN sellers s ON s.id = r.seller_id
     WHERE r.id = ?`
  )
    .bind(recordId)
    .first();

  if (!record) return null;

  const { results: items } = await env.DB.prepare(
    `SELECT
       ri.id, ri.record_id, ri.book_id, ri.copies, ri.item_date,
       ri.unit_price, ri.discount_percent, ri.discounted_price, ri.line_total,
       b.title, b.publisher, b.language
     FROM record_items ri
     JOIN books b ON b.id = ri.book_id
     WHERE ri.record_id = ?
     ORDER BY ri.id ASC`
  )
    .bind(recordId)
    .all();

  return { record, items: items || [] };
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;

    const url = new URL(request.url);
    const idParam = url.searchParams.get('id');

    // Single Record Detail
    if (idParam !== null) {
      const id = Number(idParam);
      if (!Number.isInteger(id) || id <= 0) {
        return json({ error: 'Valid record ID is required.' }, 400);
      }
      const data = await fetchSingleRecord(env, id);
      if (!data) {
        return json({ error: 'Record not found.' }, 404);
      }
      if (
        auth.user.role === 'seller' &&
        Number(data.record.seller_id) !== Number(auth.user.seller_id)
      ) {
        return json({ error: 'Access denied. You can only view your own records.' }, 403);
      }
      return json(data);
    }

    // Filtered List + Seller Summary Cards
    const sellerIdParam = url.searchParams.get('seller_id');
    const monthParam = (url.searchParams.get('month') || '').trim();
    const typeParam = (url.searchParams.get('type') || '').trim();

    const clauses = [];
    const params = [];

    if (auth.user.role === 'seller') {
      if (sellerIdParam !== null && sellerIdParam !== '' && Number(sellerIdParam) !== Number(auth.user.seller_id)) {
        return json({ error: 'Access denied. You can only view your own records.' }, 403);
      }
      clauses.push('r.seller_id = ?');
      params.push(Number(auth.user.seller_id));
    } else if (sellerIdParam && Number(sellerIdParam) > 0) {
      clauses.push('r.seller_id = ?');
      params.push(Number(sellerIdParam));
    }
    if (monthParam) {
      clauses.push('(r.month_label LIKE ? OR r.record_date LIKE ?)');
      params.push(`%${monthParam}%`, `%${monthParam}%`);
    }
    if (typeParam) {
      const normalized = typeParam.toLowerCase();
      if (auth.user.role === 'seller') {
        if (normalized === 'purchase') {
          clauses.push("LOWER(r.record_type) = 'sale'");
        } else if (normalized === 'sale') {
          clauses.push("LOWER(r.record_type) != 'sale'");
        } else {
          clauses.push('r.record_type = ?');
          params.push(typeParam);
        }
      } else {
        if (normalized === 'purchase') {
          clauses.push("LOWER(r.record_type) != 'sale'");
        } else if (normalized === 'sale') {
          clauses.push("LOWER(r.record_type) = 'sale'");
        } else {
          clauses.push('r.record_type = ?');
          params.push(typeParam);
        }
      }
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

    const recordsSql = `
      SELECT
        r.id, r.seller_id, r.month_label, r.record_date, r.record_type,
        r.grand_total, r.notes, r.created_at,
        s.name AS seller_name, s.urdu_name AS seller_urdu_name, s.city AS seller_city,
        COALESCE(agg.total_copies, 0) AS total_copies,
        COALESCE(agg.line_count, 0) AS line_count
      FROM monthly_records r
      JOIN sellers s ON s.id = r.seller_id
      LEFT JOIN (
        SELECT record_id, SUM(copies) AS total_copies, COUNT(*) AS line_count
        FROM record_items
        GROUP BY record_id
      ) agg ON agg.record_id = r.id
      ${whereSql}
      ORDER BY r.record_date DESC, r.id DESC
    `;

    const summarySql = `
      SELECT
        s.id AS seller_id,
        s.name AS seller_name,
        s.urdu_name AS seller_urdu_name,
        s.city AS seller_city,
        COUNT(r.id) AS batch_count,
        COALESCE(SUM(r.grand_total), 0) AS total_value,
        COALESCE(SUM(agg.total_copies), 0) AS total_copies
      FROM sellers s
      INNER JOIN monthly_records r ON r.seller_id = s.id
      LEFT JOIN (
        SELECT record_id, SUM(copies) AS total_copies
        FROM record_items
        GROUP BY record_id
      ) agg ON agg.record_id = r.id
      ${whereSql}
      GROUP BY s.id
      ORDER BY total_value DESC, s.name COLLATE NOCASE ASC
    `;

    const [recordsRes, summaryRes] = await Promise.all([
      env.DB.prepare(recordsSql).bind(...params).all(),
      env.DB.prepare(summarySql).bind(...params).all(),
    ]);

    const records = recordsRes.results || [];
    const periodsBySeller = new Map();
    for (const rec of records) {
      if (!rec.month_label) continue;
      let list = periodsBySeller.get(rec.seller_id);
      if (!list) {
        list = [];
        periodsBySeller.set(rec.seller_id, list);
      }
      if (!list.includes(rec.month_label)) {
        list.push(rec.month_label);
      }
    }

    const sellerSummaries = (summaryRes.results || []).map((s) => {
      const periods = periodsBySeller.get(s.seller_id) || [];
      return {
        ...s,
        periods,
        period_label: periods[0] || '',
      };
    });

    return json({
      records,
      seller_summaries: sellerSummaries,
    });
  } catch (err) {
    return json({ error: 'Failed to load records', details: err.message }, 500);
  }
}

function buildStockDeltaStatements(db, deltaByBook) {
  const stmts = [];
  for (const [bookId, delta] of deltaByBook.entries()) {
    if (!delta) continue;
    stmts.push(
      db.prepare('UPDATE books SET stock = stock + ? WHERE id = ?').bind(delta, bookId)
    );
  }
  return stmts;
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureBookStockSchema(env.DB);
    const body = await request.json();
    const existingId = body.id ? Number(body.id) : null;
    const sellerId = Number(body.seller_id);
    const monthLabel = String(body.month_label || '').trim();
    const recordDate = String(body.record_date || '').trim();
    const recordType = String(body.record_type || 'Purchase').trim();
    const notes = String(body.notes || '').trim();
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (!Number.isInteger(sellerId) || sellerId <= 0) {
      return json({ error: 'Please select a valid seller.' }, 400);
    }
    if (!monthLabel) {
      return json({ error: 'Month / Period is required.' }, 400);
    }
    if (!recordDate) {
      return json({ error: 'Record Date is required.' }, 400);
    }
    if (!rawItems.length) {
      return json({ error: 'Add at least one book line item before saving.' }, 400);
    }

    const computedItems = [];
    for (const raw of rawItems) {
      const item = computeLineItem(raw, recordDate);
      if (!Number.isInteger(item.book_id) || item.book_id <= 0) {
        return json({ error: 'Every line item must reference a valid book.' }, 400);
      }
      computedItems.push(item);
    }

    const grandTotal = computedItems.reduce((sum, item) => sum + item.line_total, 0);

    // Update existing monthly record atomically
    if (existingId && Number.isInteger(existingId) && existingId > 0) {
      const exists = await env.DB.prepare('SELECT id FROM monthly_records WHERE id = ?')
        .bind(existingId)
        .first();

      if (!exists) {
        return json({ error: 'Record to update was not found.' }, 404);
      }

      const { results: oldRows } = await env.DB.prepare(
        'SELECT book_id, SUM(copies) AS copies FROM record_items WHERE record_id = ? GROUP BY book_id'
      )
        .bind(existingId)
        .all();

      const deltaByBook = new Map();
      for (const row of oldRows || []) {
        deltaByBook.set(row.book_id, (deltaByBook.get(row.book_id) || 0) + Number(row.copies || 0));
      }
      for (const item of computedItems) {
        deltaByBook.set(item.book_id, (deltaByBook.get(item.book_id) || 0) - item.copies);
      }

      const stmts = [
        env.DB.prepare(
          `UPDATE monthly_records
           SET seller_id = ?, month_label = ?, record_date = ?, record_type = ?, grand_total = ?, notes = ?
           WHERE id = ?`
        ).bind(sellerId, monthLabel, recordDate, recordType, grandTotal, notes, existingId),
        env.DB.prepare('DELETE FROM record_items WHERE record_id = ?').bind(existingId),
        ...computedItems.map((item) =>
          env.DB.prepare(
            `INSERT INTO record_items
             (record_id, book_id, copies, item_date, unit_price, discount_percent, discounted_price, line_total)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            existingId,
            item.book_id,
            item.copies,
            item.item_date,
            item.unit_price,
            item.discount_percent,
            item.discounted_price,
            item.line_total
          )
        ),
        ...buildStockDeltaStatements(env.DB, deltaByBook),
      ];

      await env.DB.batch(stmts);
      const updated = await fetchSingleRecord(env, existingId);
      return json({ ...updated, updated: true }, 200);
    }

    // Create new monthly record
    const insertRes = await env.DB.prepare(
      `INSERT INTO monthly_records (seller_id, month_label, record_date, record_type, grand_total, notes)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(sellerId, monthLabel, recordDate, recordType, grandTotal, notes)
      .run();

    const newRecordId = insertRes.meta.last_row_id;

    try {
      const deductByBook = new Map();
      for (const item of computedItems) {
        deductByBook.set(item.book_id, (deductByBook.get(item.book_id) || 0) - item.copies);
      }

      const itemStmts = computedItems.map((item) =>
        env.DB.prepare(
          `INSERT INTO record_items
           (record_id, book_id, copies, item_date, unit_price, discount_percent, discounted_price, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          newRecordId,
          item.book_id,
          item.copies,
          item.item_date,
          item.unit_price,
          item.discount_percent,
          item.discounted_price,
          item.line_total
        )
      );
      await env.DB.batch([...itemStmts, ...buildStockDeltaStatements(env.DB, deductByBook)]);
    } catch (itemErr) {
      await env.DB.prepare('DELETE FROM monthly_records WHERE id = ?')
        .bind(newRecordId)
        .run();
      throw itemErr;
    }

    const created = await fetchSingleRecord(env, newRecordId);
    let emailNotification = null;
    if (String(created?.record?.record_type || '').trim().toLowerCase() === 'sale') {
      emailNotification = await sendMonthlySaleOrderEmails(env, {
        record: created.record,
        items: created.items,
      });
    }
    return json(
      emailNotification ? { ...created, created: true, email_notification: emailNotification } : { ...created, created: true },
      201
    );
  } catch (err) {
    return json({ error: 'Failed to save monthly record', details: err.message }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureBookStockSchema(env.DB);
    const url = new URL(request.url);
    const id = Number(url.searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return json({ error: 'Valid record ID is required.' }, 400);
    }

    const { results: oldRows } = await env.DB.prepare(
      'SELECT book_id, SUM(copies) AS copies FROM record_items WHERE record_id = ? GROUP BY book_id'
    )
      .bind(id)
      .all();

    const restoreByBook = new Map();
    for (const row of oldRows || []) {
      restoreByBook.set(row.book_id, (restoreByBook.get(row.book_id) || 0) + Number(row.copies || 0));
    }

    await env.DB.batch([
      ...buildStockDeltaStatements(env.DB, restoreByBook),
      env.DB.prepare('DELETE FROM record_items WHERE record_id = ?').bind(id),
      env.DB.prepare('DELETE FROM monthly_records WHERE id = ?').bind(id),
    ]);

    return json({ deleted: true, id });
  } catch (err) {
    return json({ error: 'Failed to delete record', details: err.message }, 500);
  }
}