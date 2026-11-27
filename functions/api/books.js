import { requireAdmin, requireAuth } from '../../lib/auth.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

const VALID_LANGUAGES = new Set(['ur', 'ar', 'en']);

function normalizeLanguage(lang) {
  const val = String(lang || 'ur').trim().toLowerCase();
  if (val === 'urdu' || val === 'ur') return 'ur';
  if (val === 'arabic' || val === 'ar') return 'ar';
  if (val === 'english' || val === 'en') return 'en';
  return VALID_LANGUAGES.has(val) ? val : 'ur';
}

function parseOptionalDiscount(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return Math.min(100, Math.max(0, num));
}

async function syncPublisherDiscount(env, publisher, hasDiscountField, discountVal) {
  if (!publisher) return;
  if (hasDiscountField) {
    const parsed = parseOptionalDiscount(discountVal);
    await env.DB.prepare(
      `INSERT INTO publishers (name, default_discount)
       VALUES (?, ?)
       ON CONFLICT(name) DO UPDATE SET default_discount = excluded.default_discount`
    )
      .bind(publisher, parsed)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO publishers (name, default_discount) VALUES (?, NULL)`
    )
      .bind(publisher)
      .run();
  }
}

const BOOK_SELECT = `
  SELECT
    b.id, b.title, b.publisher, b.language, b.retail_price, b.is_active,
    p.default_discount AS publisher_discount
  FROM books b
  LEFT JOIN publishers p ON LOWER(TRIM(b.publisher)) = LOWER(TRIM(p.name))
`;

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') || '').trim();
    const lang = (url.searchParams.get('lang') || '').trim().toLowerCase();
    const includeInactive = url.searchParams.get('include_inactive') === '1';

    const clauses = [];
    const params = [];

    if (!includeInactive) {
      clauses.push('b.is_active = 1');
    }
    if (q) {
      clauses.push('(b.title LIKE ? OR b.publisher LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
    if (lang && VALID_LANGUAGES.has(lang)) {
      clauses.push('b.language = ?');
      params.push(lang);
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const sql = `
      ${BOOK_SELECT}
      ${whereSql}
      ORDER BY b.publisher COLLATE NOCASE ASC, b.title COLLATE NOCASE ASC
    `;

    const { results } = await env.DB.prepare(sql).bind(...params).all();
    return json({ books: results || [] });
  } catch (err) {
    return json({ error: 'Failed to load books', details: err.message }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const title = String(body.title || '').trim();
    const publisher = String(body.publisher || '').trim();
    const language = normalizeLanguage(body.language);
    const retailPrice = Math.max(0, Math.round(Number(body.retail_price) || 0));

    if (!title) {
      return json({ error: 'Book title is required.' }, 400);
    }

    const hasDiscount = Object.prototype.hasOwnProperty.call(body, 'publisher_discount');
    await syncPublisherDiscount(env, publisher, hasDiscount, body.publisher_discount);

    const result = await env.DB.prepare(
      `INSERT INTO books (title, publisher, language, retail_price, is_active)
       VALUES (?, ?, ?, ?, 1)`
    )
      .bind(title, publisher, language, retailPrice)
      .run();

    const book = await env.DB.prepare(`${BOOK_SELECT} WHERE b.id = ?`)
      .bind(result.meta.last_row_id)
      .first();

    return json({ book }, 201);
  } catch (err) {
    return json({ error: 'Failed to create book', details: err.message }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) {
      return json({ error: 'Valid book ID is required.' }, 400);
    }

    const title = String(body.title || '').trim();
    const publisher = String(body.publisher || '').trim();
    const language = normalizeLanguage(body.language);
    const retailPrice = Math.max(0, Math.round(Number(body.retail_price) || 0));
    const isActive = body.is_active === undefined ? 1 : body.is_active ? 1 : 0;

    if (!title) {
      return json({ error: 'Book title is required.' }, 400);
    }

    const hasDiscount = Object.prototype.hasOwnProperty.call(body, 'publisher_discount');
    await syncPublisherDiscount(env, publisher, hasDiscount, body.publisher_discount);

    await env.DB.prepare(
      `UPDATE books
       SET title = ?, publisher = ?, language = ?, retail_price = ?, is_active = ?
       WHERE id = ?`
    )
      .bind(title, publisher, language, retailPrice, isActive, id)
      .run();

    const book = await env.DB.prepare(`${BOOK_SELECT} WHERE b.id = ?`)
      .bind(id)
      .first();

    if (!book) {
      return json({ error: 'Book not found.' }, 404);
    }

    return json({ book });
  } catch (err) {
    return json({ error: 'Failed to update book', details: err.message }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    const url = new URL(request.url);
    const id = Number(url.searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return json({ error: 'Valid book ID is required.' }, 400);
    }

    const usage = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM record_items WHERE book_id = ?')
      .bind(id)
      .first();

    if (usage && usage.cnt > 0) {
      await env.DB.prepare('UPDATE books SET is_active = 0 WHERE id = ?').bind(id).run();
      return json({
        deleted: true,
        soft_deleted: true,
        message: 'Book is linked to existing ledgers and has been archived from active catalog.',
      });
    }

    await env.DB.prepare('DELETE FROM books WHERE id = ?').bind(id).run();
    return json({ deleted: true, soft_deleted: false });
  } catch (err) {
    return json({ error: 'Failed to delete book', details: err.message }, 500);
  }
}