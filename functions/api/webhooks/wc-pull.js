import { ensureBookStockSchema, json, requireAdmin } from '../../../lib/auth.js';
import { processWooOrderEvent } from '../../../lib/wc-orders.js';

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
      `${storeUrl}/wp-json/wc/v3/orders?per_page=15&orderby=date&order=desc`,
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
