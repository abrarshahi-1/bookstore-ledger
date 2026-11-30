import { ensureSellerFinanceSchema, json, requireAuth } from '../../lib/auth.js';
import { getSellerFinancialStatement } from '../../lib/finance.js';

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureSellerFinanceSchema(env.DB);

    const url = new URL(request.url);
    if (auth.user.role === 'seller' && url.searchParams.has('seller_id')) {
      const requestedId = Number(url.searchParams.get('seller_id'));
      if (requestedId !== Number(auth.user.seller_id)) {
        return json({ error: 'Access denied. You can only view your own financial statement.' }, 403);
      }
    }

    const sellerId =
      auth.user.role === 'seller'
        ? Number(auth.user.seller_id)
        : Number(url.searchParams.get('seller_id'));

    if (!Number.isInteger(sellerId) || sellerId <= 0) {
      return json({ error: 'Valid seller_id is required.' }, 400);
    }

    const from = (url.searchParams.get('from') || '').trim();
    const to = (url.searchParams.get('to') || '').trim();

    const statement = await getSellerFinancialStatement(env.DB, sellerId, from, to);
    if (!statement) {
      return json({ error: 'Seller not found.' }, 404);
    }

    return json(statement);
  } catch (err) {
    return json({ error: 'Failed to load seller financial statement', details: err.message }, 500);
  }
}
