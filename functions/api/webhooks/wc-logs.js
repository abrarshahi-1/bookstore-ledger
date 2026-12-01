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
      `SELECT id, delivery_id, topic, wc_order_id, action, status, outcome, reason, items_json, unmatched_json, created_at
       FROM wc_webhook_deliveries
       ORDER BY id DESC
       LIMIT 50`
    ).all();

    const logs = (results || []).map((r) => ({
      id: r.id,
      delivery_id: r.delivery_id || '',
      topic: r.topic || '',
      wc_order_id: r.wc_order_id,
      action: r.action,
      status: r.status,
      outcome: r.outcome || r.action,
      reason: r.reason || '',
      matched_items: safeParseArray(r.items_json),
      unmatched_items: safeParseArray(r.unmatched_json),
      created_at: r.created_at,
    }));

    return json({
      secret_configured: Boolean(env.WC_WEBHOOK_SECRET),
      logs,
    });
  } catch (err) {
    return json({ error: 'Failed to load WooCommerce webhook logs', details: err.message }, 500);
  }
}
