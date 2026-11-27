import {
  ensureAuthSchema,
  hashPassword,
  normalizeUsername,
  requireAdmin,
  requireAuth,
  validatePassword,
  validateUsername,
} from '../../lib/auth.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

const ADMIN_SELLER_SELECT = `
  SELECT
    s.id, s.name, s.urdu_name, s.city, s.default_discount, s.phone, s.created_at,
    u.username AS portal_username,
    u.is_active AS portal_active
  FROM sellers s
  LEFT JOIN users u ON u.seller_id = s.id AND u.role = 'seller'
`;

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;

    if (auth.user.role === 'seller') {
      const { results } = await env.DB.prepare(
        `SELECT id, name, urdu_name, city, default_discount, phone, created_at
         FROM sellers
         WHERE id = ?`
      )
        .bind(auth.user.seller_id)
        .all();

      return json({ sellers: results || [] });
    }

    const { results } = await env.DB.prepare(
      `${ADMIN_SELLER_SELECT}
       ORDER BY s.name COLLATE NOCASE ASC`
    ).all();

    return json({ sellers: results || [] });
  } catch (err) {
    return json({ error: 'Failed to load sellers', details: err.message }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureAuthSchema(env.DB);

    const body = await request.json();
    const name = String(body.name || '').trim();
    const urduName = String(body.urdu_name || '').trim();
    const city = String(body.city || '').trim();
    const phone = String(body.phone || '').trim();
    const rawDiscount = Number(body.default_discount);
    const defaultDiscount = Number.isFinite(rawDiscount)
      ? Math.min(100, Math.max(0, rawDiscount))
      : 25;

    if (!name) {
      return json({ error: 'Seller English name is required.' }, 400);
    }

    const portalUsername = normalizeUsername(body.portal_username);
    const portalPassword = String(body.portal_password || '');
    const portalActive = body.portal_active === false ? 0 : 1;

    if (portalUsername) {
      const userErr = validateUsername(portalUsername);
      if (userErr) return json({ error: userErr }, 400);

      const passErr = validatePassword(portalPassword);
      if (passErr) return json({ error: `Portal login: ${passErr}` }, 400);

      const taken = await env.DB.prepare(
        `SELECT id FROM users WHERE LOWER(username) = LOWER(?)`
      )
        .bind(portalUsername)
        .first();
      if (taken) {
        return json({ error: `Username "${portalUsername}" is already in use.` }, 409);
      }
    } else if (portalPassword) {
      return json({ error: 'Enter a portal username along with the password.' }, 400);
    }

    const result = await env.DB.prepare(
      `INSERT INTO sellers (name, urdu_name, city, default_discount, phone)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(name, urduName, city, defaultDiscount, phone)
      .run();

    const sellerId = result.meta.last_row_id;

    if (portalUsername) {
      const passwordHash = await hashPassword(portalPassword);
      await env.DB.prepare(
        `INSERT INTO users (username, password_hash, role, seller_id, display_name, is_active)
         VALUES (?, ?, 'seller', ?, ?, ?)`
      )
        .bind(portalUsername, passwordHash, sellerId, name, portalActive)
        .run();
    }

    const seller = await env.DB.prepare(`${ADMIN_SELLER_SELECT} WHERE s.id = ?`)
      .bind(sellerId)
      .first();

    return json({ seller }, 201);
  } catch (err) {
    if (String(err.message || '').includes('UNIQUE')) {
      return json({ error: 'That portal username is already in use.' }, 409);
    }
    return json({ error: 'Failed to create seller', details: err.message }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureAuthSchema(env.DB);

    const body = await request.json();
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) {
      return json({ error: 'Valid seller ID is required.' }, 400);
    }

    const name = String(body.name || '').trim();
    const urduName = String(body.urdu_name || '').trim();
    const city = String(body.city || '').trim();
    const phone = String(body.phone || '').trim();
    const rawDiscount = Number(body.default_discount);
    const defaultDiscount = Number.isFinite(rawDiscount)
      ? Math.min(100, Math.max(0, rawDiscount))
      : 25;

    if (!name) {
      return json({ error: 'Seller English name is required.' }, 400);
    }

    const existingSeller = await env.DB.prepare(`SELECT id FROM sellers WHERE id = ?`)
      .bind(id)
      .first();
    if (!existingSeller) {
      return json({ error: 'Seller not found.' }, 404);
    }

    const existingUser = await env.DB.prepare(
      `SELECT id, username, is_active FROM users WHERE seller_id = ? AND role = 'seller'`
    )
      .bind(id)
      .first();

    const hasPortalField = Object.prototype.hasOwnProperty.call(body, 'portal_username');
    const portalUsername = hasPortalField ? normalizeUsername(body.portal_username) : null;
    const portalPassword = String(body.portal_password || '');
    const portalActive = body.portal_active === false ? 0 : 1;

    if (hasPortalField) {
      if (portalUsername) {
        const userErr = validateUsername(portalUsername);
        if (userErr) return json({ error: userErr }, 400);

        const taken = await env.DB.prepare(
          `SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?`
        )
          .bind(portalUsername, existingUser?.id || 0)
          .first();
        if (taken) {
          return json({ error: `Username "${portalUsername}" is already in use.` }, 409);
        }

        if (!existingUser || portalPassword !== '') {
          const passErr = validatePassword(portalPassword);
          if (passErr) return json({ error: `Portal login: ${passErr}` }, 400);
        }
      } else if (portalPassword) {
        return json({ error: 'Enter a portal username along with the password.' }, 400);
      }
    }

    await env.DB.prepare(
      `UPDATE sellers
       SET name = ?, urdu_name = ?, city = ?, default_discount = ?, phone = ?
       WHERE id = ?`
    )
      .bind(name, urduName, city, defaultDiscount, phone, id)
      .run();

    if (hasPortalField) {
      if (portalUsername) {
        if (existingUser) {
          const stmts = [];
          if (portalPassword !== '') {
            const passwordHash = await hashPassword(portalPassword);
            stmts.push(
              env.DB.prepare(
                `UPDATE users
                 SET username = ?, password_hash = ?, display_name = ?, is_active = ?
                 WHERE id = ?`
              ).bind(portalUsername, passwordHash, name, portalActive, existingUser.id)
            );
          } else {
            stmts.push(
              env.DB.prepare(
                `UPDATE users
                 SET username = ?, display_name = ?, is_active = ?
                 WHERE id = ?`
              ).bind(portalUsername, name, portalActive, existingUser.id)
            );
          }

          if (
            portalPassword !== '' ||
            portalActive !== existingUser.is_active ||
            portalUsername.toLowerCase() !== existingUser.username.toLowerCase()
          ) {
            stmts.push(
              env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(existingUser.id)
            );
          }
          await env.DB.batch(stmts);
        } else {
          const passwordHash = await hashPassword(portalPassword);
          await env.DB.prepare(
            `INSERT INTO users (username, password_hash, role, seller_id, display_name, is_active)
             VALUES (?, ?, 'seller', ?, ?, ?)`
          )
            .bind(portalUsername, passwordHash, id, name, portalActive)
            .run();
        }
      } else if (existingUser) {
        await env.DB.batch([
          env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(existingUser.id),
          env.DB.prepare(`DELETE FROM users WHERE id = ?`).bind(existingUser.id),
        ]);
      }
    }

    const seller = await env.DB.prepare(`${ADMIN_SELLER_SELECT} WHERE s.id = ?`)
      .bind(id)
      .first();

    return json({ seller });
  } catch (err) {
    if (String(err.message || '').includes('UNIQUE')) {
      return json({ error: 'That portal username is already in use.' }, 409);
    }
    return json({ error: 'Failed to update seller', details: err.message }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureAuthSchema(env.DB);

    const url = new URL(request.url);
    const id = Number(url.searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return json({ error: 'Valid seller ID is required.' }, 400);
    }

    const usage = await env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM monthly_records WHERE seller_id = ?'
    )
      .bind(id)
      .first();

    if (usage && usage.cnt > 0) {
      return json(
        { error: 'Cannot delete a seller who has saved monthly ledger records.' },
        409
      );
    }

    await env.DB.batch([
      env.DB.prepare(
        `DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE seller_id = ?)`
      ).bind(id),
      env.DB.prepare(`DELETE FROM users WHERE seller_id = ?`).bind(id),
      env.DB.prepare('DELETE FROM sellers WHERE id = ?').bind(id),
    ]);
    return json({ deleted: true });
  } catch (err) {
    return json({ error: 'Failed to delete seller', details: err.message }, 500);
  }
}
