import { ensureBookStockSchema, json, requireAdmin } from '../../../lib/auth.js';

function safeParseArray(str) {
  try {
    const parsed = JSON.parse(str || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureBookStockSchema(env.DB);

    const { results } = await env.DB.prepare(
      `SELECT id, wc_order_id, action, status, items_json, unmatched_json, created_at
       FROM wc_webhook_logs
       ORDER BY id DESC
       LIMIT 50`
    ).all();

    const logs = (results || []).map((r) => ({
      id: r.id,
      wc_order_id: r.wc_order_id,
      action: r.action,
      status: r.status,
      matched_items: safeParseArray(r.items_json),
      unmatched_items: safeParseArray(r.unmatched_json),
      created_at: r.created_at,
    }));

    return json({ logs });
  } catch (err) {
    return json({ error: 'Failed to load WooCommerce webhook logs', details: err.message }, 500);
  }
}
