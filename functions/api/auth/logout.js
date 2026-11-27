import { json, revokeSession } from '../../../lib/auth.js';

export async function onRequestPost({ request, env }) {
  try {
    const clearCookie = await revokeSession(request, env.DB);
    return json(
      { authenticated: false },
      200,
      { 'Set-Cookie': clearCookie }
    );
  } catch (err) {
    return json({ error: 'Logout failed', details: err.message }, 500);
  }
}
