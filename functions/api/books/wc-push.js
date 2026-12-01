import { ensureBookStockSchema, json, requireAdmin } from '../../../lib/auth.js';

function normalizeStoreUrl(raw) {
  let url = String(raw || '').trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  return url;
}

function getWooApiConfig(env) {
  const storeUrl = normalizeStoreUrl(env.WC_STORE_URL);
  const key = String(env.WC_CONSUMER_KEY || '').trim();
  const secret = String(env.WC_CONSUMER_SECRET || '').trim();
  return {
    configured: Boolean(storeUrl && key && secret),
    storeUrl,
    key,
    secret,
  };
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureBookStockSchema(env.DB);

    const cfg = getWooApiConfig(env);
    const { results } = await env.DB.prepare(
      `SELECT id, title, publisher, stock, isbn_gtin, wc_product_id
       FROM books
       WHERE is_active = 1 AND wc_product_id IS NOT NULL AND wc_product_id > 0
       ORDER BY title COLLATE NOCASE ASC`
    ).all();

    const mapped = (results || []).map((b) => {
      const kkStock = Number(b.stock || 0);
      return {
        book_id: b.id,
        title: b.title,
        publisher: b.publisher || '',
        wc_product_id: Number(b.wc_product_id),
        isbn_gtin: b.isbn_gtin || '',
        kk_stock: kkStock,
        wc_push_qty: Math.max(0, kkStock),
        clamped_from_negative: kkStock < 0,
        wc_live_stock: null,
        wc_stock_status: null,
      };
    });

    let liveComparisonAvailable = false;
    let wcFetchError = '';

    if (cfg.configured && mapped.length) {
      try {
        const uniqueIds = Array.from(new Set(mapped.map((m) => m.wc_product_id)));
        const liveMap = new Map();
        const basicAuth = btoa(`${cfg.key}:${cfg.secret}`);

        for (let i = 0; i < uniqueIds.length; i += 100) {
          const chunk = uniqueIds.slice(i, i + 100);
          const url = `${cfg.storeUrl}/wp-json/wc/v3/products?include=${chunk.join(',')}&per_page=100&_fields=id,stock_quantity,manage_stock,stock_status`;
          const wcRes = await fetch(url, {
            headers: {
              Accept: 'application/json',
              Authorization: `Basic ${basicAuth}`,
            },
          });
          if (!wcRes.ok) {
            const errTxt = await wcRes.text().catch(() => '');
            wcFetchError = `WooCommerce REST API returned HTTP ${wcRes.status}${errTxt ? `: ${errTxt.replace(/<[^>]+>/g, ' ').trim().slice(0, 120)}` : ''}`;
            break;
          }
          const wcProducts = await wcRes.json().catch(() => []);
          if (Array.isArray(wcProducts)) {
            for (const p of wcProducts) {
              liveMap.set(Number(p.id), {
                stock_quantity:
                  p.stock_quantity !== null && p.stock_quantity !== undefined
                    ? Number(p.stock_quantity)
                    : null,
                manage_stock: Boolean(p.manage_stock),
                stock_status: p.stock_status || '',
              });
            }
          }
        }

        if (!wcFetchError) {
          liveComparisonAvailable = true;
          for (const m of mapped) {
            const live = liveMap.get(m.wc_product_id);
            if (live) {
              m.wc_live_stock = live.manage_stock ? live.stock_quantity : (live.stock_status === 'outofstock' ? 0 : live.stock_quantity);
              m.wc_stock_status = live.stock_status;
            }
          }
        }
      } catch (fetchErr) {
        wcFetchError = fetchErr.message || 'Could not reach WooCommerce REST API.';
      }
    }

    return json({
      configured: cfg.configured,
      store_url: cfg.storeUrl || '',
      live_comparison_available: liveComparisonAvailable,
      wc_fetch_error: wcFetchError,
      mapped_count: mapped.length,
      negative_count: mapped.filter((m) => m.clamped_from_negative).length,
      items: mapped,
    });
  } catch (err) {
    return json({ error: 'Failed to prepare WooCommerce stock push preview', details: err.message }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureBookStockSchema(env.DB);

    const cfg = getWooApiConfig(env);
    if (!cfg.configured) {
      return json(
        {
          error:
            'WooCommerce REST API credentials are not configured. Set WC_STORE_URL, WC_CONSUMER_KEY, and WC_CONSUMER_SECRET in Cloudflare Pages secrets.',
        },
        400
      );
    }

    const body = await request.json();
    const bookIds = Array.isArray(body.book_ids)
      ? body.book_ids.map(Number).filter((id) => Number.isInteger(id) && id > 0)
      : [];

    let query = `SELECT id, title, stock, wc_product_id FROM books WHERE is_active = 1 AND wc_product_id IS NOT NULL AND wc_product_id > 0`;
    const params = [];
    if (bookIds.length) {
      query += ` AND id IN (${bookIds.map(() => '?').join(', ')})`;
      params.push(...bookIds);
    }

    const { results } = await env.DB.prepare(query).bind(...params).all();
    const targetMap = new Map();
    for (const b of results || []) {
      const wcId = Number(b.wc_product_id);
      if (!Number.isInteger(wcId) || wcId <= 0) continue;
      targetMap.set(wcId, {
        id: wcId,
        manage_stock: true,
        stock_quantity: Math.max(0, Math.round(Number(b.stock || 0))),
      });
    }
    const targets = Array.from(targetMap.values());

    if (!targets.length) {
      return json({ error: 'No mapped books with WC Product ID found to push.' }, 400);
    }

    const basicAuth = btoa(`${cfg.key}:${cfg.secret}`);
    const endpoint = `${cfg.storeUrl}/wp-json/wc/v3/products/batch`;

    let updatedCount = 0;
    const errors = [];
    const CHUNK = 50;

    for (let i = 0; i < targets.length; i += CHUNK) {
      const slice = targets.slice(i, i + CHUNK);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Basic ${basicAuth}`,
        },
        body: JSON.stringify({ update: slice }),
      });

      const rawText = await res.text();
      let data = {};
      try {
        data = JSON.parse(rawText || '{}');
      } catch {
        data = {};
      }

      if (!res.ok) {
        const snippet = rawText ? rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
        return json(
          {
            error: data.message || `WooCommerce API error (${res.status})${snippet ? `: ${snippet}` : ''}`,
            wc_status: res.status,
            wc_code: data.code || '',
          },
          502
        );
      }

      const updated = Array.isArray(data.update) ? data.update : [];
      for (const item of updated) {
        if (item.error) {
          errors.push({ wc_product_id: item.id, message: item.error.message || 'Update failed' });
        } else {
          updatedCount++;
        }
      }
    }

    return json({
      ok: true,
      pushed_count: updatedCount,
      error_count: errors.length,
      errors,
    });
  } catch (err) {
    return json({ error: 'Failed to push stock to WooCommerce', details: err.message }, 500);
  }
}
