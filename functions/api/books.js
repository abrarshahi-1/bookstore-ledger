import { ensureBookStockSchema, requireAdmin, requireAuth } from '../../lib/auth.js';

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

function parseStockValue(val, fallback = 0) {
  if (val === '' || val === null || val === undefined) return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(num);
}

function parseWeightGrams(val, fallback = 0) {
  if (val === '' || val === null || val === undefined) return fallback;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num);
}

function parseIsbnGtin(val) {
  const str = String(val || '').trim();
  if (!str || str.toLowerCase() === 'yoast_seo') return '';
  return str.slice(0, 64);
}

function parseWcProductId(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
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

const BOOK_WITH_KHATA_SELECT = `
  SELECT
    b.id, b.title, b.publisher, b.language, b.retail_price, b.stock,
    b.weight_grams, b.isbn_gtin, b.wc_product_id, b.is_active,
    p.default_discount AS publisher_discount,
    COALESCE(kh.khata_copies, 0) AS khata_copies,
    COALESCE(kh.khata_batches, 0) AS khata_batches
  FROM books b
  LEFT JOIN publishers p ON LOWER(TRIM(b.publisher)) = LOWER(TRIM(p.name))
`;

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureBookStockSchema(env.DB);

    const url = new URL(request.url);
    const historyIdParam = url.searchParams.get('history_id');

    // Per-book Seller Khata History
    if (historyIdParam !== null) {
      const bookId = Number(historyIdParam);
      if (!Number.isInteger(bookId) || bookId <= 0) {
        return json({ error: 'Valid book ID is required.' }, 400);
      }

      const isSeller = auth.user.role === 'seller';
      const khataSubquery = isSeller
        ? `LEFT JOIN (
             SELECT ri.book_id, SUM(ri.copies) AS khata_copies, COUNT(DISTINCT ri.record_id) AS khata_batches
             FROM record_items ri
             JOIN monthly_records mr ON mr.id = ri.record_id
             WHERE mr.seller_id = ?
             GROUP BY ri.book_id
           ) kh ON kh.book_id = b.id`
        : `LEFT JOIN (
             SELECT book_id, SUM(copies) AS khata_copies, COUNT(DISTINCT record_id) AS khata_batches
             FROM record_items
             GROUP BY book_id
           ) kh ON kh.book_id = b.id`;

      const bookParams = isSeller ? [Number(auth.user.seller_id), bookId] : [bookId];
      const book = await env.DB.prepare(`${BOOK_WITH_KHATA_SELECT} ${khataSubquery} WHERE b.id = ?`)
        .bind(...bookParams)
        .first();

      if (!book) {
        return json({ error: 'Book not found.' }, 404);
      }

      const historyClauses = ['ri.book_id = ?'];
      const historyParams = [bookId];
      if (isSeller) {
        historyClauses.push('mr.seller_id = ?');
        historyParams.push(Number(auth.user.seller_id));
      }

      const { results: entries } = await env.DB.prepare(
        `SELECT
           ri.id AS item_id,
           ri.record_id,
           ri.copies,
           COALESCE(NULLIF(ri.item_date, ''), mr.record_date) AS item_date,
           ri.unit_price,
           ri.discount_percent,
           ri.discounted_price,
           ri.line_total,
           mr.seller_id,
           mr.month_label,
           mr.record_date,
           mr.record_type,
           s.name AS seller_name,
           s.urdu_name AS seller_urdu_name
         FROM record_items ri
         JOIN monthly_records mr ON mr.id = ri.record_id
         JOIN sellers s ON s.id = mr.seller_id
         WHERE ${historyClauses.join(' AND ')}
         ORDER BY COALESCE(NULLIF(ri.item_date, ''), mr.record_date) DESC, mr.id DESC, ri.id DESC`
      )
        .bind(...historyParams)
        .all();

      const rows = entries || [];
      const totalKhataCopies = rows.reduce((sum, r) => sum + (Number(r.copies) || 0), 0);
      const totalKhataValue = rows.reduce((sum, r) => sum + (Number(r.line_total) || 0), 0);

      if (
        isSeller &&
        String(book.publisher || '').trim().toLowerCase() !== 'ibn al-arabi foundation' &&
        rows.length === 0
      ) {
        return json({ error: 'Access denied.' }, 403);
      }

      return json({
        book,
        entries: rows,
        total_khata_copies: totalKhataCopies,
        total_khata_value: totalKhataValue,
      });
    }

    const q = (url.searchParams.get('q') || '').trim();
    const lang = (url.searchParams.get('lang') || '').trim().toLowerCase();
    const includeInactive = url.searchParams.get('include_inactive') === '1';

    const clauses = [];
    const params = [];
    const isSeller = auth.user.role === 'seller';

    const khataJoin = isSeller
      ? `LEFT JOIN (
           SELECT ri.book_id, SUM(ri.copies) AS khata_copies, COUNT(DISTINCT ri.record_id) AS khata_batches
           FROM record_items ri
           JOIN monthly_records mr ON mr.id = ri.record_id
           WHERE mr.seller_id = ?
           GROUP BY ri.book_id
         ) kh ON kh.book_id = b.id`
      : `LEFT JOIN (
           SELECT book_id, SUM(copies) AS khata_copies, COUNT(DISTINCT record_id) AS khata_batches
           FROM record_items
           GROUP BY book_id
         ) kh ON kh.book_id = b.id`;

    if (isSeller) {
      params.push(Number(auth.user.seller_id));
      clauses.push("LOWER(TRIM(b.publisher)) = 'ibn al-arabi foundation'");
    }

    if (!includeInactive) {
      clauses.push('b.is_active = 1');
    }
    if (q) {
      clauses.push(
        "(b.title LIKE ? OR b.publisher LIKE ? OR b.isbn_gtin LIKE ? OR CAST(COALESCE(b.wc_product_id, '') AS TEXT) LIKE ?)"
      );
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (lang && VALID_LANGUAGES.has(lang)) {
      clauses.push('b.language = ?');
      params.push(lang);
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const sql = `
      ${BOOK_WITH_KHATA_SELECT}
      ${khataJoin}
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
    await ensureBookStockSchema(env.DB);

    const body = await request.json();
    const title = String(body.title || '').trim();
    const publisher = String(body.publisher || '').trim();
    const language = normalizeLanguage(body.language);
    const retailPrice = Math.max(0, Math.round(Number(body.retail_price) || 0));
    const stock = parseStockValue(body.stock, 0);
    const weightGrams =
      body.weight_kg !== undefined && body.weight_kg !== null && body.weight_kg !== ''
        ? parseWeightGrams(Number(body.weight_kg) * 1000, 0)
        : parseWeightGrams(body.weight_grams, 0);
    const isbnGtin = parseIsbnGtin(body.isbn_gtin);
    const wcProductId = parseWcProductId(body.wc_product_id);

    if (!title) {
      return json({ error: 'Book title is required.' }, 400);
    }

    const hasDiscount = Object.prototype.hasOwnProperty.call(body, 'publisher_discount');
    await syncPublisherDiscount(env, publisher, hasDiscount, body.publisher_discount);

    const result = await env.DB.prepare(
      `INSERT INTO books (title, publisher, language, retail_price, stock, weight_grams, isbn_gtin, wc_product_id, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
      .bind(title, publisher, language, retailPrice, stock, weightGrams, isbnGtin, wcProductId)
      .run();

    const book = await env.DB.prepare(
      `${BOOK_WITH_KHATA_SELECT}
       LEFT JOIN (
         SELECT book_id, SUM(copies) AS khata_copies, COUNT(DISTINCT record_id) AS khata_batches
         FROM record_items
         GROUP BY book_id
       ) kh ON kh.book_id = b.id
       WHERE b.id = ?`
    )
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
    await ensureBookStockSchema(env.DB);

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

    const existing = await env.DB.prepare(
      'SELECT id, stock, weight_grams, isbn_gtin, wc_product_id FROM books WHERE id = ?'
    )
      .bind(id)
      .first();
    if (!existing) {
      return json({ error: 'Book not found.' }, 404);
    }

    const hasStock = Object.prototype.hasOwnProperty.call(body, 'stock');
    const stock = hasStock ? parseStockValue(body.stock, existing.stock) : existing.stock;
    const hasWeightKg = Object.prototype.hasOwnProperty.call(body, 'weight_kg');
    const hasWeight = Object.prototype.hasOwnProperty.call(body, 'weight_grams');
    const weightGrams = hasWeightKg
      ? parseWeightGrams(Number(body.weight_kg) * 1000, existing.weight_grams || 0)
      : hasWeight
        ? parseWeightGrams(body.weight_grams, existing.weight_grams || 0)
        : Number(existing.weight_grams || 0);
    const hasIsbn = Object.prototype.hasOwnProperty.call(body, 'isbn_gtin');
    const isbnGtin = hasIsbn ? parseIsbnGtin(body.isbn_gtin) : existing.isbn_gtin || '';
    const hasWcId = Object.prototype.hasOwnProperty.call(body, 'wc_product_id');
    const wcProductId = hasWcId ? parseWcProductId(body.wc_product_id) : existing.wc_product_id;

    const hasDiscount = Object.prototype.hasOwnProperty.call(body, 'publisher_discount');
    await syncPublisherDiscount(env, publisher, hasDiscount, body.publisher_discount);

    await env.DB.prepare(
      `UPDATE books
       SET title = ?, publisher = ?, language = ?, retail_price = ?, stock = ?, weight_grams = ?, isbn_gtin = ?, wc_product_id = ?, is_active = ?
       WHERE id = ?`
    )
      .bind(title, publisher, language, retailPrice, stock, weightGrams, isbnGtin, wcProductId, isActive, id)
      .run();

    const book = await env.DB.prepare(
      `${BOOK_WITH_KHATA_SELECT}
       LEFT JOIN (
         SELECT book_id, SUM(copies) AS khata_copies, COUNT(DISTINCT record_id) AS khata_batches
         FROM record_items
         GROUP BY book_id
       ) kh ON kh.book_id = b.id
       WHERE b.id = ?`
    )
      .bind(id)
      .first();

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
