const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

export async function onRequestGet({ env }) {
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, name, urdu_name, city, default_discount, phone, created_at
       FROM sellers
       ORDER BY name COLLATE NOCASE ASC`
    ).all();

    return json({ sellers: results || [] });
  } catch (err) {
    return json({ error: 'Failed to load sellers', details: err.message }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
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

    const result = await env.DB.prepare(
      `INSERT INTO sellers (name, urdu_name, city, default_discount, phone)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(name, urduName, city, defaultDiscount, phone)
      .run();

    const seller = await env.DB.prepare(
      `SELECT id, name, urdu_name, city, default_discount, phone, created_at
       FROM sellers WHERE id = ?`
    )
      .bind(result.meta.last_row_id)
      .first();

    return json({ seller }, 201);
  } catch (err) {
    return json({ error: 'Failed to create seller', details: err.message }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {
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

    await env.DB.prepare(
      `UPDATE sellers
       SET name = ?, urdu_name = ?, city = ?, default_discount = ?, phone = ?
       WHERE id = ?`
    )
      .bind(name, urduName, city, defaultDiscount, phone, id)
      .run();

    const seller = await env.DB.prepare(
      `SELECT id, name, urdu_name, city, default_discount, phone, created_at
       FROM sellers WHERE id = ?`
    )
      .bind(id)
      .first();

    if (!seller) {
      return json({ error: 'Seller not found.' }, 404);
    }

    return json({ seller });
  } catch (err) {
    return json({ error: 'Failed to update seller', details: err.message }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  try {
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

    await env.DB.prepare('DELETE FROM sellers WHERE id = ?').bind(id).run();
    return json({ deleted: true });
  } catch (err) {
    return json({ error: 'Failed to delete seller', details: err.message }, 500);
  }
}