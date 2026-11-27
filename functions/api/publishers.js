import { requireAdmin } from '../../lib/auth.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

function parseDiscount(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return Math.min(100, Math.max(0, num));
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    // Keep publishers table synced with any publisher present in books
    await env.DB.prepare(
      `INSERT OR IGNORE INTO publishers (name, default_discount)
       SELECT DISTINCT TRIM(publisher), NULL
       FROM books
       WHERE TRIM(publisher) != ''`
    ).run();

    const { results } = await env.DB.prepare(
      `SELECT
         p.id,
         p.name,
         p.default_discount,
         COUNT(CASE WHEN b.is_active = 1 THEN 1 END) AS book_count
       FROM publishers p
       LEFT JOIN books b ON LOWER(TRIM(b.publisher)) = LOWER(TRIM(p.name))
       GROUP BY p.id
       ORDER BY p.name COLLATE NOCASE ASC`
    ).all();

    return json({ publishers: results || [] });
  } catch (err) {
    return json({ error: 'Failed to load publishers', details: err.message }, 500);
  }
}

async function upsertPublishers(request, env) {
  const body = await request.json();
  const list = Array.isArray(body.publishers) ? body.publishers : [body];
  const stmts = [];

  for (const item of list) {
    const name = String(item.name || '').trim();
    if (!name) continue;
    const discount = parseDiscount(item.default_discount);
    stmts.push(
      env.DB.prepare(
        `INSERT INTO publishers (name, default_discount)
         VALUES (?, ?)
         ON CONFLICT(name) DO UPDATE SET default_discount = excluded.default_discount`
      ).bind(name, discount)
    );
  }

  if (!stmts.length) {
    return json({ error: 'At least one valid publisher name is required.' }, 400);
  }

  const CHUNK_SIZE = 100;
  for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
    await env.DB.batch(stmts.slice(i, i + CHUNK_SIZE));
  }

  const { results } = await env.DB.prepare(
    `SELECT
       p.id,
       p.name,
       p.default_discount,
       COUNT(CASE WHEN b.is_active = 1 THEN 1 END) AS book_count
     FROM publishers p
     LEFT JOIN books b ON LOWER(TRIM(b.publisher)) = LOWER(TRIM(p.name))
     GROUP BY p.id
     ORDER BY p.name COLLATE NOCASE ASC`
  ).all();

  return json({ publishers: results || [], updated: stmts.length });
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    return await upsertPublishers(request, env);
  } catch (err) {
    return json({ error: 'Failed to save publisher discount', details: err.message }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    return await upsertPublishers(request, env);
  } catch (err) {
    return json({ error: 'Failed to update publisher discount', details: err.message }, 500);
  }
}