import { ensureBookStockSchema, json } from '../../../lib/auth.js';

const DEDUCT_STATUSES = new Set(['processing', 'completed']);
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

export async function onRequestPost({ request, env }) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('X-WC-Webhook-Signature') || '';
    const trimmedBody = rawBody.trim();

    // Handle WooCommerce's initial webhook_id=... verification ping
    if (/^webhook_id=\d+/i.test(trimmedBody)) {
      if (signature && env.WC_WEBHOOK_SECRET) {
        const valid = await verifyWooSignature(rawBody, signature, env.WC_WEBHOOK_SECRET);
        if (!valid) {
          return json({ error: 'Invalid webhook signature.' }, 401);
        }
      }
      return json({ ok: true, ping: true });
    }

    if (!env.WC_WEBHOOK_SECRET) {
      return json({ error: 'WC_WEBHOOK_SECRET is not configured.' }, 500);
    }

    const isValidSig = await verifyWooSignature(rawBody, signature, env.WC_WEBHOOK_SECRET);
    if (!isValidSig) {
      return json({ error: 'Invalid or missing X-WC-Webhook-Signature.' }, 401);
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return json({ error: 'Invalid JSON payload.' }, 400);
    }

    const wcOrderId = Number(payload?.id);
    const status = String(payload?.status || '').trim().toLowerCase();

    if (!Number.isInteger(wcOrderId) || wcOrderId <= 0) {
      return json({ ok: true, ignored: true, reason: 'Missing valid order id.' });
    }

    let action = '';
    if (DEDUCT_STATUSES.has(status)) {
      action = 'deduct';
    } else if (RESTORE_STATUSES.has(status)) {
      action = 'restore';
    } else {
      return json({ ok: true, ignored: true, wc_order_id: wcOrderId, status });
    }

    await ensureBookStockSchema(env.DB);

    const existingAction = await env.DB.prepare(
      `SELECT id FROM wc_webhook_logs WHERE wc_order_id = ? AND action = ?`
    )
      .bind(wcOrderId, action)
      .first();

    if (existingAction) {
      return json({
        ok: true,
        duplicate: true,
        wc_order_id: wcOrderId,
        action,
        status,
      });
    }

    if (action === 'restore') {
      const priorDeduct = await env.DB.prepare(
        `SELECT id FROM wc_webhook_logs WHERE wc_order_id = ? AND action = 'deduct'`
      )
        .bind(wcOrderId)
        .first();
      if (!priorDeduct) {
        return json({
          ok: true,
          ignored: true,
          wc_order_id: wcOrderId,
          action,
          status,
          reason: 'No prior deduct entry found for this order.',
        });
      }
    }

    const lineItems = Array.isArray(payload?.line_items) ? payload.line_items : [];
    const { results: allBooks } = await env.DB.prepare(
      `SELECT id, title, stock, isbn_gtin, wc_product_id FROM books`
    ).all();

    const byWcId = new Map();
    const byIsbn = new Map();
    for (const b of allBooks || []) {
      if (b.wc_product_id) byWcId.set(Number(b.wc_product_id), b);
      const norm = normalizeIsbn(b.isbn_gtin);
      if (norm) byIsbn.set(norm, b);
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
      matched_count: matchedItems.length,
      unmatched_count: unmatchedItems.length,
      matched_items: matchedItems,
      unmatched_items: unmatchedItems,
    });
  } catch (err) {
    return json({ error: 'WooCommerce webhook processing failed', details: err.message }, 500);
  }
}
