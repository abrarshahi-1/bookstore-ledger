import { ensureSellerFinanceSchema, json, requireAuth } from '../../../lib/auth.js';
import { getSellerFinancialStatement } from '../../../lib/finance.js';

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;

    if (auth.user.role !== 'seller') {
      return json({ error: 'Seller account session required for this endpoint.' }, 403);
    }

    const sessionSellerId = Number(auth.user.seller_id);
    if (!Number.isInteger(sessionSellerId) || sessionSellerId <= 0) {
      return json({ error: 'Invalid seller session.' }, 401);
    }

    const url = new URL(request.url);
    if (url.searchParams.has('seller_id')) {
      const requestedId = Number(url.searchParams.get('seller_id'));
      if (requestedId !== sessionSellerId) {
        return json({ error: 'Access denied. Cannot query another seller account.' }, 403);
      }
    }

    await ensureSellerFinanceSchema(env.DB);

    const from = (url.searchParams.get('from') || '').trim();
    const to = (url.searchParams.get('to') || '').trim();

    const statement = await getSellerFinancialStatement(env.DB, sessionSellerId, from, to);
    if (!statement) {
      return json({ error: 'Seller account not found.' }, 404);
    }

    return json(statement);
  } catch (err) {
    return json({ error: 'Failed to load seller dashboard', details: err.message }, 500);
  }
}
