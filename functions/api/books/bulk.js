import { ensureBookStockSchema, requireAdmin } from '../../../lib/auth.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const URDU_SPECIFIC_REGEX = /[پٹچڈڑژکگںہھےی]/;

function inferLanguage(rawLang, title) {
  const val = String(rawLang || '').trim().toLowerCase();
  if (val === 'ur' || val === 'urdu') return 'ur';
  if (val === 'ar' || val === 'arabic') return 'ar';
  if (val === 'en' || val === 'english') return 'en';
  if (URDU_SPECIFIC_REGEX.test(title)) return 'ur';
  if (RTL_REGEX.test(title)) return 'ar';
  return 'en';
}

function makeKey(title, publisher) {
  return `${title.trim().toLowerCase()}||${publisher.trim().toLowerCase()}`;
}

function parseOptionalDiscount(val) {
  if (val === '' || val === null || val === undefined) return undefined;
  const cleaned = String(val).replace(/[^\d.]/g, '');
  if (!cleaned) return undefined;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return undefined;
  return Math.min(100, Math.max(0, num));
}

function parseOptionalStock(val) {
  if (val === '' || val === null || val === undefined) return undefined;
  const cleaned = String(val).replace(/[^\d-]/g, '');
  if (!cleaned || cleaned === '-') return undefined;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return undefined;
  return Math.round(num);
}

function parseIsbnGtin(val) {
  const str = String(val || '').trim();
  if (!str || str.toLowerCase() === 'yoast_seo') return undefined;
  return str.slice(0, 64);
}

function parseWcProductId(val) {
  if (val === '' || val === null || val === undefined) return undefined;
  const num = Number(val);
  if (!Number.isInteger(num) || num <= 0) return undefined;
  return num;
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureBookStockSchema(env.DB);
    const body = await request.json();
    const incoming = Array.isArray(body.books) ? body.books : [];

    if (!incoming.length) {
      return json({ error: 'No book rows supplied for bulk import.' }, 400);
    }

    const { results: existingRows } = await env.DB.prepare(
      'SELECT id, title, publisher, isbn_gtin, wc_product_id FROM books'
    ).all();

    const existingMap = new Map();
    const existingByWcId = new Map();
    const existingByIsbn = new Map();
    for (const row of existingRows || []) {
      existingMap.set(makeKey(row.title, row.publisher), row);
      if (row.wc_product_id) existingByWcId.set(Number(row.wc_product_id), row);
      const normIsbn = String(row.isbn_gtin || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      if (normIsbn) existingByIsbn.set(normIsbn, row);
    }

    const deduped = new Map();
    const publisherDiscounts = new Map();
    let skipped = 0;

    for (const item of incoming) {
      const title = String(item.title || '').trim();
      const publisher = String(item.publisher || '').trim();
      const priceNum = Number(String(item.retail_price ?? item.price ?? 0).replace(/[^\d.]/g, ''));
      const retailPrice = Number.isFinite(priceNum) ? Math.max(0, Math.round(priceNum)) : 0;

      if (!title) {
        skipped += 1;
        continue;
      }

      const language = inferLanguage(item.language, title);
      const stock = parseOptionalStock(item.stock);
      const isbnGtin = parseIsbnGtin(item.isbn_gtin ?? item.isbn ?? item.gtin);
      const wcProductId = parseWcProductId(item.wc_product_id ?? item.wc_id);
      deduped.set(makeKey(title, publisher), {
        title,
        publisher,
        retail_price: retailPrice,
        language,
        stock,
        isbn_gtin: isbnGtin,
        wc_product_id: wcProductId,
      });

      if (publisher) {
        const pubKey = publisher.toLowerCase();
        const disc = parseOptionalDiscount(item.publisher_discount ?? item.discount);
        if (disc !== undefined) {
          publisherDiscounts.set(pubKey, { name: publisher, discount: disc });
        } else if (!publisherDiscounts.has(pubKey)) {
          publisherDiscounts.set(pubKey, { name: publisher, discount: undefined });
        }
      }
    }

    const statements = [];
    let inserted = 0;
    let updated = 0;

    for (const { name, discount } of publisherDiscounts.values()) {
      if (discount !== undefined) {
        statements.push(
          env.DB.prepare(
            `INSERT INTO publishers (name, default_discount)
             VALUES (?, ?)
             ON CONFLICT(name) DO UPDATE SET default_discount = excluded.default_discount`
          ).bind(name, discount)
        );
      } else {
        statements.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO publishers (name, default_discount) VALUES (?, NULL)`
          ).bind(name)
        );
      }
    }

    for (const [key, item] of deduped.entries()) {
      const normIsbn = item.isbn_gtin
        ? item.isbn_gtin.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
        : '';
      const existingRow =
        (item.wc_product_id && existingByWcId.get(item.wc_product_id)) ||
        (normIsbn && existingByIsbn.get(normIsbn)) ||
        existingMap.get(key);
      if (existingRow) {
        const finalStock = item.stock !== undefined ? item.stock : existingRow.stock;
        const finalIsbn = item.isbn_gtin !== undefined ? item.isbn_gtin : (existingRow.isbn_gtin || '');
        const finalWcId =
          item.wc_product_id !== undefined ? item.wc_product_id : existingRow.wc_product_id;

        if (item.stock !== undefined) {
          statements.push(
            env.DB.prepare(
              `UPDATE books
               SET retail_price = ?, language = ?, stock = ?, isbn_gtin = ?, wc_product_id = ?, is_active = 1
               WHERE id = ?`
            ).bind(item.retail_price, item.language, finalStock, finalIsbn, finalWcId, existingRow.id)
          );
        } else {
          statements.push(
            env.DB.prepare(
              `UPDATE books
               SET retail_price = ?, language = ?, isbn_gtin = ?, wc_product_id = ?, is_active = 1
               WHERE id = ?`
            ).bind(item.retail_price, item.language, finalIsbn, finalWcId, existingRow.id)
          );
        }
        updated += 1;
      } else {
        statements.push(
          env.DB.prepare(
            `INSERT INTO books (title, publisher, language, retail_price, stock, isbn_gtin, wc_product_id, is_active)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
          ).bind(
            item.title,
            item.publisher,
            item.language,
            item.retail_price,
            item.stock ?? 0,
            item.isbn_gtin ?? '',
            item.wc_product_id ?? null
          )
        );
        inserted += 1;
      }
    }

    const CHUNK_SIZE = 100;
    for (let i = 0; i < statements.length; i += CHUNK_SIZE) {
      await env.DB.batch(statements.slice(i, i + CHUNK_SIZE));
    }

    return json({
      inserted,
      updated,
      skipped,
      total: inserted + updated,
    });
  } catch (err) {
    return json({ error: 'Bulk CSV import failed', details: err.message }, 500);
  }
}