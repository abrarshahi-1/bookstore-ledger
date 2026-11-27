import {
  createSession,
  ensureAuthSchema,
  hasAdminAccount,
  hashPassword,
  json,
  normalizeUsername,
  sanitizeUserRow,
  validatePassword,
  validateUsername,
} from '../../../lib/auth.js';

export async function onRequestPost({ request, env }) {
  try {
    await ensureAuthSchema(env.DB);
    if (await hasAdminAccount(env.DB)) {
      return json(
        { error: 'An admin account already exists. Please sign in instead.' },
        403
      );
    }

    const body = await request.json();
    const username = normalizeUsername(body.username || 'admin');
    const displayName = String(body.display_name || 'Administrator').trim() || 'Administrator';
    const password = String(body.password || '');

    const userErr = validateUsername(username);
    if (userErr) return json({ error: userErr }, 400);

    const passErr = validatePassword(password);
    if (passErr) return json({ error: passErr }, 400);

    const passwordHash = await hashPassword(password);

    const insertRes = await env.DB.prepare(
      `INSERT INTO users (username, password_hash, role, seller_id, display_name, is_active)
       VALUES (?, ?, 'admin', NULL, ?, 1)`
    )
      .bind(username, passwordHash, displayName)
      .run();

    const userId = insertRes.meta.last_row_id;
    const cookie = await createSession(env.DB, userId, request);

    const user = sanitizeUserRow({
      id: userId,
      username,
      display_name: displayName,
      role: 'admin',
      seller_id: null,
    });

    return json(
      { authenticated: true, user },
      201,
      { 'Set-Cookie': cookie }
    );
  } catch (err) {
    if (String(err.message || '').includes('UNIQUE')) {
      return json({ error: 'That username is already taken.' }, 409);
    }
    return json({ error: 'Admin setup failed', details: err.message }, 500);
  }
}
