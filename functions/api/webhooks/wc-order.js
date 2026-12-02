import { ensureBookStockSchema, json } from '../../../lib/auth.js';
import { buildDeliveryInsert, processWooOrderEvent } from '../../../lib/wc-orders.js';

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

    const result = await processWooOrderEvent(env.DB, payload, {
      deliveryId,
      topic: topic || 'order.updated',
      logIgnored: true,
      logDuplicates: true,
    });
    return json(result);
  } catch (err) {
    return json({ error: 'WooCommerce webhook processing failed', details: err.message }, 500);
  }
}
