import {
  createSession,
  ensureAuthSchema,
  json,
  normalizeUsername,
  sanitizeUserRow,
  verifyPassword,
} from '../../../lib/auth.js';

export async function onRequestPost({ request, env }) {
  try {
    await ensureAuthSchema(env.DB);
    const body = await request.json();
    const username = normalizeUsername(body.username);
    const password = String(body.password || '');

    if (!username || !password) {
      return json({ error: 'Username and password are required.' }, 400);
    }

    const row = await env.DB.prepare(
      `SELECT
         u.id,
         u.username,
         u.password_hash,
         u.role,
         u.seller_id,
         u.display_name,
         u.is_active,
         sel.name AS seller_name,
         sel.urdu_name AS seller_urdu_name,
         sel.city AS seller_city
       FROM users u
       LEFT JOIN sellers sel ON sel.id = u.seller_id
       WHERE LOWER(u.username) = LOWER(?)`
    )
      .bind(username)
      .first();

    if (!row) {
      return json({ error: 'Invalid username or password.' }, 401);
    }

    if (row.is_active !== 1) {
      return json({ error: 'This account has been disabled. Contact the administrator.' }, 403);
    }

    const valid = await verifyPassword(password, row.password_hash);
    if (!valid) {
      return json({ error: 'Invalid username or password.' }, 401);
    }

    if (row.role === 'seller' && !row.seller_id) {
      return json({ error: 'Seller account is not linked to a valid seller profile.' }, 403);
    }

    const cookie = await createSession(env.DB, row.id, request);
    const user = sanitizeUserRow(row);

    return json(
      { authenticated: true, user },
      200,
      { 'Set-Cookie': cookie }
    );
  } catch (err) {
    return json({ error: 'Login failed', details: err.message }, 500);
  }
}
