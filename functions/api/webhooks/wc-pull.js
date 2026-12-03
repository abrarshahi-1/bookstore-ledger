import { ensureBookStockSchema, json, requireAdmin } from '../../../lib/auth.js';
import {
  DEDUCT_STATUSES,
  RESTORE_STATUSES,
  fetchCandidateBooksForItems,
  processWooOrderEvent,
} from '../../../lib/wc-orders.js';

function normalizeStoreUrl(raw) {
  let url = String(raw || '').trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  return url;
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureBookStockSchema(env.DB);

    const storeUrl = normalizeStoreUrl(env.WC_STORE_URL);
    const key = String(env.WC_CONSUMER_KEY || '').trim();
    const secret = String(env.WC_CONSUMER_SECRET || '').trim();

    if (!storeUrl || !key || !secret) {
      return json(
        {
          error:
            'WooCommerce REST API credentials are not configured (WC_STORE_URL, WC_CONSUMER_KEY, WC_CONSUMER_SECRET).',
        },
        400
      );
    }

    const basicAuth = btoa(`${key}:${secret}`);
    const wcRes = await fetch(
      `${storeUrl}/wp-json/wc/v3/orders?per_page=15&orderby=date&order=desc&_fields=id,status,line_items`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'KitabKhata-Sync/1.0',
          Authorization: `Basic ${basicAuth}`,
        },
      }
    );

    const rawText = await wcRes.text();
    let orders = null;
    try {
      orders = JSON.parse(rawText || '[]');
    } catch {
      orders = null;
    }

    if (!wcRes.ok || !Array.isArray(orders)) {
      const snippet = rawText
        ? rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
        : '';
      return json(
        {
          error:
            (orders && orders.message) ||
            `WooCommerce Orders API error (${wcRes.status})${snippet ? `: ${snippet}` : ''}`,
        },
        502
      );
    }

    // Batch-check existing locks in 1 query to avoid per-order D1 reads on free tier
    const orderIds = orders
      .map((o) => Number(o?.id || 0))
      .filter((id) => Number.isInteger(id) && id > 0);
    const locksMap = new Map();
    if (orderIds.length) {
      const placeholders = orderIds.map(() => '?').join(', ');
      const { results: lockRows } = await env.DB.prepare(
        `SELECT wc_order_id, action FROM wc_webhook_logs WHERE wc_order_id IN (${placeholders})`
      )
        .bind(...orderIds)
        .all();
      for (const r of lockRows || []) {
        const oid = Number(r.wc_order_id);
        if (!locksMap.has(oid)) locksMap.set(oid, new Set());
        locksMap.get(oid).add(r.action);
      }
    }

    // Only load books for orders that actually need processing
    const pendingLineItems = [];
    for (const order of orders) {
      const oid = Number(order?.id || 0);
      const st = String(order?.status || '').trim().toLowerCase().replace(/^wc-/, '');
      const action = DEDUCT_STATUSES.has(st)
        ? 'deduct'
        : RESTORE_STATUSES.has(st)
          ? 'restore'
          : '';
      if (!action) continue;
      const locks = locksMap.get(oid) || new Set();
      if (locks.has(action)) continue;
      if (action === 'restore' && !locks.has('deduct')) continue;
      if (Array.isArray(order?.line_items)) {
        pendingLineItems.push(...order.line_items);
      }
    }

    const preloadedBooks = pendingLineItems.length
      ? await fetchCandidateBooksForItems(env.DB, pendingLineItems)
      : [];

    let applied = 0;
    let duplicates = 0;
    let ignored = 0;
    const errors = [];

    for (const order of orders) {
      try {
        const res = await processWooOrderEvent(env.DB, order, {
          deliveryId: '',
          topic: 'rest_api_pull',
          logIgnored: false,
          logDuplicates: false,
          preloadedLocks: locksMap,
          preloadedBooks,
        });
        if (res.duplicate) duplicates++;
        else if (res.ignored) ignored++;
        else applied++;
      } catch (ordErr) {
        errors.push({ wc_order_id: order?.id || 0, message: ordErr.message });
      }
    }

    return json({
      ok: true,
      fetched: orders.length,
      applied,
      duplicates,
      ignored,
      errors,
    });
  } catch (err) {
    return json(
      { error: `Failed to pull recent WooCommerce orders: ${err.message}`, details: err.message },
      500
    );
  }
}
