import { ensureBookStockSchema, json, requireAdmin } from '../../../lib/auth.js';

function normalizeTitle(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[|،,.\-–—:()\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeIsbn(s) {
  const str = String(s || '').trim();
  if (!str || str.toLowerCase() === 'yoast_seo') return '';
  return str.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

function parseWcId(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function parseWcStock(val, inStockVal) {
  if (val !== '' && val !== null && val !== undefined) {
    const num = Number(val);
    if (Number.isFinite(num)) return Math.round(num);
  }
  if (String(inStockVal) === '0') return 0;
  return null;
}

function findBestTitleMatch(wcName, books) {
  const fullNorm = normalizeTitle(wcName);
  if (!fullNorm) return null;

  const exact = books.find((b) => b._normTitle === fullNorm);
  if (exact) return { book: exact, matchBy: 'title_exact' };

  const segments = String(wcName || '')
    .split(/[|—–-]+/)
    .map((seg) => normalizeTitle(seg))
    .filter((seg) => seg.length >= 4)
    .sort((a, b) => b.length - a.length);

  for (const seg of segments) {
    const segExact = books.find((b) => b._normTitle === seg);
    if (segExact) return { book: segExact, matchBy: 'title_segment' };
  }

  for (const seg of segments) {
    const partial = books.find(
      (b) => b._normTitle.length >= 4 && (b._normTitle.includes(seg) || seg.includes(b._normTitle))
    );
    if (partial) return { book: partial, matchBy: 'title_partial' };
  }

  return null;
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureBookStockSchema(env.DB);

    const body = await request.json();
    const mode = String(body.mode || 'dry_run').trim().toLowerCase();

    if (mode === 'apply') {
      const updates = Array.isArray(body.updates) ? body.updates : [];
      if (!updates.length) {
        return json({ error: 'No updates selected to apply.' }, 400);
      }

      const stmts = [];
      for (const u of updates) {
        const bookId = Number(u.book_id);
        if (!Number.isInteger(bookId) || bookId <= 0) continue;

        const existing = await env.DB.prepare(
          'SELECT id, stock, isbn_gtin, wc_product_id FROM books WHERE id = ?'
        )
          .bind(bookId)
          .first();
        if (!existing) continue;

        const nextStock =
          u.sync_stock && u.wc_stock !== null && u.wc_stock !== undefined && Number.isFinite(Number(u.wc_stock))
            ? Math.round(Number(u.wc_stock))
            : Number(existing.stock || 0);

        const nextIsbn =
          u.sync_metadata && u.isbn_gtin
            ? String(u.isbn_gtin).trim().slice(0, 64)
            : existing.isbn_gtin || '';

        const nextWcId =
          u.sync_metadata && parseWcId(u.wc_product_id)
            ? parseWcId(u.wc_product_id)
            : existing.wc_product_id;

        stmts.push(
          env.DB.prepare(
            `UPDATE books SET stock = ?, isbn_gtin = ?, wc_product_id = ? WHERE id = ?`
          ).bind(nextStock, nextIsbn, nextWcId, bookId)
        );
      }

      const CHUNK = 100;
      for (let i = 0; i < stmts.length; i += CHUNK) {
        await env.DB.batch(stmts.slice(i, i + CHUNK));
      }

      return json({ applied: stmts.length });
    }

    // Read-only Dry Run
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length) {
      return json({ error: 'No WooCommerce product rows supplied for dry-run.' }, 400);
    }

    const { results: bookRows } = await env.DB.prepare(
      `SELECT id, title, publisher, language, retail_price, stock, isbn_gtin, wc_product_id, is_active
       FROM books
       ORDER BY title COLLATE NOCASE ASC`
    ).all();

    const books = (bookRows || []).map((b) => ({
      ...b,
      _normTitle: normalizeTitle(b.title),
      _normIsbn: normalizeIsbn(b.isbn_gtin),
    }));

    const byWcId = new Map();
    const byIsbn = new Map();
    for (const b of books) {
      if (b.wc_product_id) byWcId.set(Number(b.wc_product_id), b);
      if (b._normIsbn) byIsbn.set(b._normIsbn, b);
    }

    const matched = [];
    const unmatched = [];
    let stockMismatchCount = 0;
    let metadataLinkCount = 0;
    let negativeStockCount = 0;

    for (const raw of items) {
      const wcId = parseWcId(raw.wc_product_id);
      const rawIsbn = String(raw.isbn_gtin || '').trim();
      const cleanIsbn = rawIsbn.toLowerCase() === 'yoast_seo' ? '' : rawIsbn.slice(0, 64);
      const normIsbn = normalizeIsbn(cleanIsbn);
      const wcTitle = String(raw.wc_title || '').trim();
      const wcStock = parseWcStock(raw.wc_stock, raw.wc_in_stock);

      let book = null;
      let matchBy = '';

      if (wcId && byWcId.has(wcId)) {
        book = byWcId.get(wcId);
        matchBy = 'wc_product_id';
      } else if (normIsbn && byIsbn.has(normIsbn)) {
        book = byIsbn.get(normIsbn);
        matchBy = 'isbn_gtin';
      } else {
        const titleMatch = findBestTitleMatch(wcTitle, books);
        if (titleMatch) {
          book = titleMatch.book;
          matchBy = titleMatch.matchBy;
        }
      }

      if (!book) {
        unmatched.push({
          wc_product_id: wcId,
          isbn_gtin: cleanIsbn,
          wc_title: wcTitle,
          wc_stock: wcStock,
          wc_in_stock: raw.wc_in_stock ?? '',
          wc_price: raw.wc_price ?? '',
        });
        continue;
      }

      const kkStock = Number(book.stock || 0);
      const isNegativeKkStock = kkStock < 0;
      const stockDiffers = wcStock !== null && wcStock !== kkStock;
      const needsMetadataLink =
        (wcId && Number(book.wc_product_id || 0) !== wcId) ||
        (cleanIsbn && String(book.isbn_gtin || '').trim() !== cleanIsbn);

      if (stockDiffers) stockMismatchCount++;
      if (needsMetadataLink) metadataLinkCount++;
      if (isNegativeKkStock) negativeStockCount++;

      matched.push({
        wc_product_id: wcId,
        isbn_gtin: cleanIsbn,
        wc_title: wcTitle,
        wc_stock: wcStock,
        book_id: book.id,
        book_title: book.title,
        book_publisher: book.publisher || '',
        kk_stock: kkStock,
        is_negative_kk_stock: isNegativeKkStock,
        kk_isbn_gtin: book.isbn_gtin || '',
        kk_wc_product_id: book.wc_product_id || null,
        match_by: matchBy,
        stock_differs: stockDiffers,
        needs_metadata_link: Boolean(needsMetadataLink),
      });
    }

    return json({
      dry_run: true,
      summary: {
        total_wc: items.length,
        matched_count: matched.length,
        stock_mismatch_count: stockMismatchCount,
        metadata_to_link_count: metadataLinkCount,
        negative_stock_count: negativeStockCount,
        unmatched_count: unmatched.length,
      },
      matched,
      unmatched,
    });
  } catch (err) {
    return json({ error: 'WooCommerce sync failed', details: err.message }, 500);
  }
}
