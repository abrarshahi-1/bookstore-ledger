import { ensureBookStockSchema, json } from '../../../lib/auth.js';

const DEDUCT_STATUSES = new Set(['processing', 'completed', 'booked', 'paid']);
const RESTORE_STATUSES = new Set(['cancelled', 'refunded', 'failed']);

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifyWooSignature(rawBody, signatureHeader, secret) {
  if (!secret || !signatureHeader) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody));
  const bytes = new Uint8Array(sigBuf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const expectedBase64 = btoa(binary);
  return constantTimeEqual(signatureHeader.trim(), expectedBase64);
}

function normalizeIsbn(val) {
  const str = String(val || '').trim();
  if (!str || str.toLowerCase() === 'yoast_seo') return '';
  return str.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

function normalizeTitle(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/[|،,.\-–—:()\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCandidateIsbns(item) {
  const candidates = [];
  const pushVal = (v) => {
    const norm = normalizeIsbn(v);
    if (norm && norm.length >= 4 && !candidates.includes(norm)) {
      candidates.push(norm);
    }
  };

  if (item.global_unique_id) pushVal(item.global_unique_id);
  if (item.sku) pushVal(item.sku);

  if (Array.isArray(item.meta_data)) {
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

function buildDeliveryInsert(db, {
  deliveryId = '',
  topic = '',
  wcOrderId = 0,
  action = '',
  status = '',
  outcome = '',
  reason = '',
  matchedItems = [],
  unmatchedItems = [],
}) {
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

export async function onRequestPost({ request, env }) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('X-WC-Webhook-Signature') || '';
    const topic = request.headers.get('X-WC-Webhook-Topic') || '';
    const resource = String(request.headers.get('X-WC-Webhook-Resource') || '').trim().toLowerCase();
    const deliveryId = request.headers.get('X-WC-Webhook-Delivery-ID') || '';
    const trimmedBody = rawBody.trim();
    const sigPreview = signature
      ? `${signature.slice(0, 12)}... (len=${signature.length})`
      : '(missing)';

    let parsedMeta = null;
    try {
      if (trimmedBody.startsWith('{')) parsedMeta = JSON.parse(rawBody);
    } catch {
      parsedMeta = null;
    }
    const metaOrderId = Number(parsedMeta?.id || 0);
    const metaStatus = String(parsedMeta?.status || '').trim().toLowerCase();

    // Handle WooCommerce's initial webhook_id=... verification ping
    if (/^webhook_id=\d+/i.test(trimmedBody)) {
      await ensureBookStockSchema(env.DB);
      if (signature && env.WC_WEBHOOK_SECRET) {
        const valid = await verifyWooSignature(rawBody, signature, env.WC_WEBHOOK_SECRET);
        if (!valid) {
          await buildDeliveryInsert(env.DB, {
            deliveryId,
            topic: topic || 'ping',
            wcOrderId: 0,
            action: 'rejected',
            status: 'ping',
            outcome: 'rejected',
            reason: `invalid_signature on ping (sig=${sigPreview})`,
          }).run();
          return json({ error: 'Invalid webhook signature.' }, 401);
        }
      }
      await buildDeliveryInsert(env.DB, {
        deliveryId,
        topic: topic || 'ping',
        wcOrderId: 0,
        action: 'ping',
        status: 'ping',
        outcome: 'ping',
        reason: 'WooCommerce webhook verification ping accepted.',
      }).run();
      return json({ ok: true, ping: true });
    }

    if (!env.WC_WEBHOOK_SECRET) {
      await ensureBookStockSchema(env.DB);
      await buildDeliveryInsert(env.DB, {
        deliveryId,
        topic,
        wcOrderId: Number.isInteger(metaOrderId) && metaOrderId > 0 ? metaOrderId : 0,
        action: 'rejected',
        status: metaStatus,
        outcome: 'rejected',
        reason: `missing_secret: WC_WEBHOOK_SECRET is not configured on Cloudflare Pages (sig=${sigPreview}).`,
      }).run();
      return json({ error: 'WC_WEBHOOK_SECRET is not configured.' }, 500);
    }

    const isValidSig = await verifyWooSignature(rawBody, signature, env.WC_WEBHOOK_SECRET);
    if (!isValidSig) {
      await ensureBookStockSchema(env.DB);
      await buildDeliveryInsert(env.DB, {
        deliveryId,
        topic,
        wcOrderId: Number.isInteger(metaOrderId) && metaOrderId > 0 ? metaOrderId : 0,
        action: 'rejected',
        status: metaStatus,
        outcome: 'rejected',
        reason: `invalid_signature: X-WC-Webhook-Signature failed HMAC-SHA256 check (sig=${sigPreview}, topic=${topic || 'none'}).`,
      }).run();
      return json({ error: 'Invalid or missing X-WC-Webhook-Signature.' }, 401);
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return json({ error: 'Invalid JSON payload.' }, 400);
    }

    await ensureBookStockSchema(env.DB);

    // Delivery-level deduplication
    if (deliveryId) {
      const seenDelivery = await env.DB.prepare(
        `SELECT id FROM wc_webhook_deliveries WHERE delivery_id = ?`
      )
        .bind(deliveryId)
        .first();
      if (seenDelivery) {
        return json({ ok: true, duplicate: true, delivery_id: deliveryId });
      }
    }

    const wcOrderId = Number(payload?.id);
    const status = String(payload?.status || '').trim().toLowerCase().replace(/^wc-/, '');

    // Loop guard: ignore non-order webhook topics (e.g. product.updated triggered by a stock push)
    if (resource && resource !== 'order') {
      const reason = `Ignored non-order webhook resource "${resource}" (loop safety).`;
      await buildDeliveryInsert(env.DB, {
        deliveryId,
        topic,
        wcOrderId: Number.isInteger(wcOrderId) && wcOrderId > 0 ? wcOrderId : 0,
        action: 'ignored',
        status,
        outcome: 'ignored',
        reason,
      }).run();
      return json({ ok: true, ignored: true, reason });
    }

    if (!Number.isInteger(wcOrderId) || wcOrderId <= 0) {
      await buildDeliveryInsert(env.DB, {
        deliveryId,
        topic,
        wcOrderId: 0,
        action: 'ignored',
        status,
        outcome: 'ignored',
        reason: 'Missing valid order id.',
      }).run();
      return json({ ok: true, ignored: true, reason: 'Missing valid order id.' });
    }

    let action = '';
    if (DEDUCT_STATUSES.has(status)) {
      action = 'deduct';
    } else if (RESTORE_STATUSES.has(status)) {
      action = 'restore';
    } else {
      const reason = `Order status "${status || 'unknown'}" does not trigger stock change.`;
      await buildDeliveryInsert(env.DB, {
        deliveryId,
        topic,
        wcOrderId,
        action: 'ignored',
        status,
        outcome: 'ignored',
        reason,
      }).run();
      return json({ ok: true, ignored: true, wc_order_id: wcOrderId, status, reason });
    }

    const existingAction = await env.DB.prepare(
      `SELECT id FROM wc_webhook_logs WHERE wc_order_id = ? AND action = ?`
    )
      .bind(wcOrderId, action)
      .first();

    if (existingAction) {
      const reason = `Already processed "${action}" for WC Order #${wcOrderId}.`;
      await buildDeliveryInsert(env.DB, {
        deliveryId,
        topic,
        wcOrderId,
        action,
        status,
        outcome: 'duplicate',
        reason,
      }).run();
      return json({
        ok: true,
        duplicate: true,
        wc_order_id: wcOrderId,
        action,
        status,
        reason,
      });
    }

    if (action === 'restore') {
      const priorDeduct = await env.DB.prepare(
        `SELECT id FROM wc_webhook_logs WHERE wc_order_id = ? AND action = 'deduct'`
      )
        .bind(wcOrderId)
        .first();
      if (!priorDeduct) {
        const reason = 'No prior stock deduction found for this order.';
        await buildDeliveryInsert(env.DB, {
          deliveryId,
          topic,
          wcOrderId,
          action,
          status,
          outcome: 'ignored',
          reason,
        }).run();
        return json({
          ok: true,
          ignored: true,
          wc_order_id: wcOrderId,
          action,
          status,
          reason,
        });
      }
    }

    const lineItems = Array.isArray(payload?.line_items) ? payload.line_items : [];
    const { results: allBooks } = await env.DB.prepare(
      `SELECT id, title, stock, isbn_gtin, wc_product_id FROM books`
    ).all();

    const byWcId = new Map();
    const byIsbn = new Map();
    const byTitle = new Map();
    for (const b of allBooks || []) {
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

      const productId = Number(item?.product_id || 0);
      let book = productId > 0 ? byWcId.get(productId) : null;
      let matchedBy = book ? 'wc_product_id' : '';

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
          wc_product_id: productId || null,
          quantity: qty,
          matched_by: matchedBy,
        });
      } else {
        unmatchedItems.push({
          product_id: productId || null,
          variation_id: Number(item?.variation_id || 0) || null,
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
      env.DB.prepare(
        `INSERT INTO wc_webhook_logs (wc_order_id, action, status, items_json, unmatched_json)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(
        wcOrderId,
        action,
        status,
        JSON.stringify(matchedItems),
        JSON.stringify(unmatchedItems)
      ),
      buildDeliveryInsert(env.DB, {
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
          env.DB.prepare(`UPDATE books SET stock = MAX(0, stock - ?) WHERE id = ?`).bind(qty, bookId)
        );
      } else {
        stmts.push(
          env.DB.prepare(`UPDATE books SET stock = stock + ? WHERE id = ?`).bind(qty, bookId)
        );
      }
    }

    try {
      await env.DB.batch(stmts);
    } catch (batchErr) {
      if (String(batchErr.message || '').includes('UNIQUE')) {
        return json({
          ok: true,
          duplicate: true,
          wc_order_id: wcOrderId,
          action,
          status,
        });
      }
      throw batchErr;
    }

    return json({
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
    });
  } catch (err) {
    return json({ error: 'WooCommerce webhook processing failed', details: err.message }, 500);
  }
}
