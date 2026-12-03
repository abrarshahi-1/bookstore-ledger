export const DEDUCT_STATUSES = new Set(['processing', 'completed', 'booked', 'paid']);
export const RESTORE_STATUSES = new Set(['cancelled', 'refunded', 'failed']);

export function normalizeIsbn(val) {
  const str = String(val || '').trim();
  if (!str || str.toLowerCase() === 'yoast_seo') return '';
  return str.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

export function normalizeTitle(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/[|،,.\-–—:()\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractCandidateIsbns(item) {
  const candidates = [];
  const pushVal = (v) => {
    const norm = normalizeIsbn(v);
    if (norm && norm.length >= 4 && !candidates.includes(norm)) {
      candidates.push(norm);
    }
  };

  if (item?.global_unique_id) pushVal(item.global_unique_id);
  if (item?.sku) pushVal(item.sku);

  if (Array.isArray(item?.meta_data)) {
    for (const meta of item.meta_data) {
      const k = String(meta?.key || '').toLowerCase();
      if (
        k.includes('gtin') ||
        k.includes('isbn') ||
        k.includes('ean') ||
        k.includes('upc') ||
        k === '_global_unique_id'
      ) {
        pushVal(meta.value);
      }
    }
  }
  return candidates;
}

export function buildDeliveryInsert(
  db,
  {
    deliveryId = '',
    topic = '',
    wcOrderId = 0,
    action = '',
    status = '',
    outcome = '',
    reason = '',
    matchedItems = [],
    unmatchedItems = [],
  }
) {
  return db
    .prepare(
      `INSERT OR IGNORE INTO wc_webhook_deliveries
       (delivery_id, topic, wc_order_id, action, status, outcome, reason, items_json, unmatched_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      String(deliveryId || '').trim(),
      String(topic || '').trim(),
      Number(wcOrderId || 0),
      String(action || ''),
      String(status || ''),
      String(outcome || ''),
      String(reason || ''),
      JSON.stringify(matchedItems),
      JSON.stringify(unmatchedItems)
    );
}

/**
 * Loads only the candidate books needed for a set of line items using indexed queries,
 * avoiding full-table scans on D1 free tier.
 */
export async function fetchCandidateBooksForItems(db, lineItems) {
  const wcIds = new Set();
  let needsIsbnOrTitleFallback = false;

  for (const item of lineItems) {
    const vid = Number(item?.variation_id || 0);
    const pid = Number(item?.product_id || 0);
    if (vid > 0) wcIds.add(vid);
    if (pid > 0) wcIds.add(pid);
    if (extractCandidateIsbns(item).length > 0 || item?.name) {
      needsIsbnOrTitleFallback = true;
    }
  }

  const byId = new Map();
  const idList = Array.from(wcIds);
  for (let i = 0; i < idList.length; i += 80) {
    const chunk = idList.slice(i, i + 80);
    const placeholders = chunk.map(() => '?').join(', ');
    const { results } = await db
      .prepare(
        `SELECT id, title, stock, isbn_gtin, wc_product_id
         FROM books
         WHERE wc_product_id IN (${placeholders})`
      )
      .bind(...chunk)
      .all();
    for (const row of results || []) {
      byId.set(Number(row.id), row);
    }
  }

  // Check if all line items already matched by wc_product_id
  const matchedWcIds = new Set(
    Array.from(byId.values())
      .map((b) => Number(b.wc_product_id || 0))
      .filter((id) => id > 0)
  );
  const allMatchedById = lineItems.every((item) => {
    const qty = Math.max(0, Math.round(Number(item?.quantity || 0)));
    if (qty <= 0) return true;
    const vid = Number(item?.variation_id || 0);
    const pid = Number(item?.product_id || 0);
    return (vid > 0 && matchedWcIds.has(vid)) || (pid > 0 && matchedWcIds.has(pid));
  });

  if (!allMatchedById && needsIsbnOrTitleFallback) {
    // Only scan books with isbn_gtin populated (indexed) or unmapped books if needed
    const { results: isbnRows } = await db
      .prepare(
        `SELECT id, title, stock, isbn_gtin, wc_product_id
         FROM books
         WHERE isbn_gtin != ''`
      )
      .all();
    for (const row of isbnRows || []) {
      byId.set(Number(row.id), row);
    }
  }

  return Array.from(byId.values());
}

/**
 * Processes a WooCommerce order payload idempotently (deduct or restore stock)
 * and records the outcome in wc_webhook_deliveries.
 */
export async function processWooOrderEvent(
  db,
  payload,
  {
    deliveryId = '',
    topic = 'order.updated',
    logIgnored = true,
    logDuplicates = true,
    preloadedLocks = null,
    preloadedBooks = null,
  } = {}
) {
  const wcOrderId = Number(payload?.id);
  const status = String(payload?.status || '').trim().toLowerCase().replace(/^wc-/, '');

  if (!Number.isInteger(wcOrderId) || wcOrderId <= 0) {
    if (logIgnored) {
      await buildDeliveryInsert(db, {
        deliveryId,
        topic,
        wcOrderId: 0,
        action: 'ignored',
        status,
        outcome: 'ignored',
        reason: 'Missing valid order id.',
      }).run();
    }
    return { ok: true, ignored: true, reason: 'Missing valid order id.' };
  }

  let action = '';
  if (DEDUCT_STATUSES.has(status)) {
    action = 'deduct';
  } else if (RESTORE_STATUSES.has(status)) {
    action = 'restore';
  } else {
    const reason = `Order status "${status || 'unknown'}" does not trigger stock change.`;
    if (logIgnored) {
      await buildDeliveryInsert(db, {
        deliveryId,
        topic,
        wcOrderId,
        action: 'ignored',
        status,
        outcome: 'ignored',
        reason,
      }).run();
    }
    return { ok: true, ignored: true, wc_order_id: wcOrderId, status, reason };
  }

  // Single query to get existing locks for this order (unless preloaded by batch pull)
  let orderLocks = preloadedLocks ? preloadedLocks.get(wcOrderId) : null;
  if (!orderLocks) {
    const { results: lockRows } = await db
      .prepare(`SELECT action FROM wc_webhook_logs WHERE wc_order_id = ?`)
      .bind(wcOrderId)
      .all();
    orderLocks = new Set((lockRows || []).map((r) => r.action));
  }

  if (orderLocks.has(action)) {
    const reason = `Already processed "${action}" for WC Order #${wcOrderId}.`;
    if (logDuplicates) {
      await buildDeliveryInsert(db, {
        deliveryId,
        topic,
        wcOrderId,
        action,
        status,
        outcome: 'duplicate',
        reason,
      }).run();
    }
    return { ok: true, duplicate: true, wc_order_id: wcOrderId, action, status, reason };
  }

  if (action === 'restore' && !orderLocks.has('deduct')) {
    const reason = 'No prior stock deduction found for this order.';
    if (logIgnored) {
      await buildDeliveryInsert(db, {
        deliveryId,
        topic,
        wcOrderId,
        action,
        status,
        outcome: 'ignored',
        reason,
      }).run();
    }
    return { ok: true, ignored: true, wc_order_id: wcOrderId, action, status, reason };
  }

  const lineItems = Array.isArray(payload?.line_items) ? payload.line_items : [];
  const candidateBooks = preloadedBooks || (await fetchCandidateBooksForItems(db, lineItems));

  const byWcId = new Map();
  const byIsbn = new Map();
  const byTitle = new Map();
  for (const b of candidateBooks) {
    if (b.wc_product_id) byWcId.set(Number(b.wc_product_id), b);
    const norm = normalizeIsbn(b.isbn_gtin);
    if (norm) byIsbn.set(norm, b);
    const normT = normalizeTitle(b.title);
    if (normT && !byTitle.has(normT)) byTitle.set(normT, b);
  }

  const qtyByBookId = new Map();
  const matchedItems = [];
  const unmatchedItems = [];

  for (const item of lineItems) {
    const qty = Math.max(0, Math.round(Number(item?.quantity || 0)));
    if (qty <= 0) continue;

    const variationId = Number(item?.variation_id || 0);
    const productId = Number(item?.product_id || 0);

    let book = variationId > 0 ? byWcId.get(variationId) : null;
    let matchedBy = book ? 'wc_variation_id' : '';

    if (!book && productId > 0) {
      book = byWcId.get(productId);
      if (book) matchedBy = 'wc_product_id';
    }

    const candidateIsbns = extractCandidateIsbns(item);
    if (!book && candidateIsbns.length) {
      for (const cand of candidateIsbns) {
        if (byIsbn.has(cand)) {
          book = byIsbn.get(cand);
          matchedBy = 'isbn_gtin';
          break;
        }
      }
    }

    if (!book && item?.name) {
      const itemTitle = normalizeTitle(item.name);
      if (itemTitle && byTitle.has(itemTitle)) {
        book = byTitle.get(itemTitle);
        matchedBy = 'title_exact';
      }
    }

    if (book) {
      qtyByBookId.set(book.id, (qtyByBookId.get(book.id) || 0) + qty);
      matchedItems.push({
        book_id: book.id,
        title: book.title,
        wc_product_id: variationId || productId || null,
        quantity: qty,
        matched_by: matchedBy,
      });
    } else {
      unmatchedItems.push({
        product_id: productId || null,
        variation_id: variationId || null,
        name: String(item?.name || ''),
        sku: String(item?.sku || ''),
        quantity: qty,
      });
    }
  }

  const outcome =
    matchedItems.length && unmatchedItems.length
      ? 'partial'
      : matchedItems.length
        ? 'applied'
        : 'unmatched';
  const reason =
    matchedItems.length > 0
      ? `${action === 'deduct' ? 'Deducted' : 'Restored'} ${matchedItems.length} line item(s)${unmatchedItems.length ? `; ${unmatchedItems.length} unmatched` : ''}.`
      : `No matching Kitab Khata books found (${unmatchedItems.length} unmatched).`;

  const stmts = [
    db
      .prepare(
        `INSERT INTO wc_webhook_logs (wc_order_id, action, status, items_json, unmatched_json)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(
        wcOrderId,
        action,
        status,
        JSON.stringify(matchedItems),
        JSON.stringify(unmatchedItems)
      ),
    buildDeliveryInsert(db, {
      deliveryId,
      topic,
      wcOrderId,
      action,
      status,
      outcome,
      reason,
      matchedItems,
      unmatchedItems,
    }),
  ];

  for (const [bookId, qty] of qtyByBookId.entries()) {
    if (action === 'deduct') {
      stmts.push(
        db.prepare(`UPDATE books SET stock = MAX(0, stock - ?) WHERE id = ?`).bind(qty, bookId)
      );
    } else {
      stmts.push(
        db.prepare(`UPDATE books SET stock = stock + ? WHERE id = ?`).bind(qty, bookId)
      );
    }
  }

  try {
    await db.batch(stmts);
  } catch (batchErr) {
    if (String(batchErr.message || '').includes('UNIQUE')) {
      return { ok: true, duplicate: true, wc_order_id: wcOrderId, action, status };
    }
    throw batchErr;
  }

  return {
    ok: true,
    wc_order_id: wcOrderId,
    action,
    status,
    outcome,
    reason,
    matched_count: matchedItems.length,
    unmatched_count: unmatchedItems.length,
    matched_items: matchedItems,
    unmatched_items: unmatchedItems,
  };
}
