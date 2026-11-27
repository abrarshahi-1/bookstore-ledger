import { getSessionUser, hasAdminAccount, json } from '../../../lib/auth.js';

export async function onRequestGet({ request, env }) {
  try {
    const user = await getSessionUser(request, env);
    if (user) {
      return json({
        authenticated: true,
        needs_admin_setup: false,
        user,
      });
    }

    const adminExists = await hasAdminAccount(env.DB);
    return json({
      authenticated: false,
      needs_admin_setup: !adminExists,
      user: null,
    });
  } catch (err) {
    return json({ error: 'Failed to verify session', details: err.message }, 500);
  }
}
