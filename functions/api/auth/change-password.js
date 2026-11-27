import {
  createSession,
  hashPassword,
  json,
  requireAuth,
  validatePassword,
  verifyPassword,
} from '../../../lib/auth.js';

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;

    const body = await request.json();
    const currentPassword = String(body.current_password || '');
    const newPassword = String(body.new_password || '');

    if (!currentPassword) {
      return json({ error: 'Current password is required.' }, 400);
    }

    const passErr = validatePassword(newPassword);
    if (passErr) return json({ error: passErr }, 400);

    const row = await env.DB.prepare(`SELECT id, password_hash FROM users WHERE id = ?`)
      .bind(auth.user.id)
      .first();

    if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
      return json({ error: 'Current password is incorrect.' }, 401);
    }

    const nextHash = await hashPassword(newPassword);
    await env.DB.batch([
      env.DB.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).bind(nextHash, auth.user.id),
      env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(auth.user.id),
    ]);

    const cookie = await createSession(env.DB, auth.user.id, request);
    return json({ updated: true }, 200, { 'Set-Cookie': cookie });
  } catch (err) {
    return json({ error: 'Failed to update password', details: err.message }, 500);
  }
}
