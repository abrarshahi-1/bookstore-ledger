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

function makeAuthHeaders(cfg) {
  const basicAuth = btoa(`${cfg.key}:${cfg.secret}`);
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `Basic ${basicAuth}`,
  };
}

async function safeParseJsonResponse(res) {
  const rawText = await res.text();
  let data = null;
  try {
    data = JSON.parse(rawText || '{}');
  } catch {
    data = null;
  }
  const snippet = rawText
    ? rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
    : '';
  return { data, snippet };
}

async function resolveVariationParentId(cfg, wcProductId) {
  const url = `${cfg.storeUrl}/wp-json/wc/v3/products/${wcProductId}?_fields=id,parent_id,type`;
  const res = await fetch(url, { headers: makeAuthHeaders(cfg) });
  if (!res.ok) return null;
  const prod = await res.json().catch(() => null);
  const parentId = Number(prod?.parent_id || 0);
  return Number.isInteger(parentId) && parentId > 0 ? parentId : null;
}

async function pushSingleVariationStock(cfg, parentId, variationId, stockQty) {
  const endpoint = `${cfg.storeUrl}/wp-json/wc/v3/products/${parentId}/variations/${variationId}`;
  const res = await fetch(endpoint, {
    method: 'PUT',
    headers: makeAuthHeaders(cfg),
    body: JSON.stringify({
      manage_stock: true,
      stock_quantity: stockQty,
    }),
  });
  const { data, snippet } = await safeParseJsonResponse(res);
  if (!res.ok) {
    return {
      ok: false,
      message: data?.message || `HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`,
    };
  }
  return { ok: true };
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureBookStockSchema(env.DB);

    const cfg = getWooApiConfig(env);
    const { results } = await env.DB.prepare(
      `SELECT id, title, publisher, stock, isbn_gtin, wc_product_id, wc_parent_id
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
        wc_parent_id: b.wc_parent_id ? Number(b.wc_parent_id) : null,
        isbn_gtin: b.isbn_gtin || '',
        kk_stock: kkStock,
        wc_push_qty: Math.max(0, kkStock),
        clamped_from_negative: kkStock < 0,
        wc_live_stock: null,
        wc_stock_status: null,
        wc_type: b.wc_parent_id ? 'variation' : null,
      };
    });

    let liveComparisonAvailable = false;
    let wcFetchError = '';

    if (cfg.configured && mapped.length) {
      try {
        const uniqueIds = Array.from(new Set(mapped.map((m) => m.wc_product_id)));
        const liveMap = new Map();
        const headers = makeAuthHeaders(cfg);

        for (let i = 0; i < uniqueIds.length; i += 100) {
          const chunk = uniqueIds.slice(i, i + 100);
          const url = `${cfg.storeUrl}/wp-json/wc/v3/products?include=${chunk.join(',')}&per_page=100&_fields=id,parent_id,type,stock_quantity,manage_stock,stock_status`;
          const wcRes = await fetch(url, { headers });
          if (!wcRes.ok) {
            const { snippet } = await safeParseJsonResponse(wcRes);
            wcFetchError = `WooCommerce REST API returned HTTP ${wcRes.status}${snippet ? `: ${snippet}` : ''}`;
            break;
          }
          const wcProducts = await wcRes.json().catch(() => []);
          if (Array.isArray(wcProducts)) {
            for (const p of wcProducts) {
              liveMap.set(Number(p.id), {
                parent_id: Number(p.parent_id || 0),
                type: p.type || '',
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
          const parentUpdateStmts = [];
          for (const m of mapped) {
            const live = liveMap.get(m.wc_product_id);
            if (live) {
              m.wc_type = live.type || (live.parent_id > 0 ? 'variation' : 'simple');
              if (live.parent_id > 0) {
                m.wc_parent_id = live.parent_id;
                parentUpdateStmts.push(
                  env.DB.prepare(`UPDATE books SET wc_parent_id = ? WHERE id = ? AND COALESCE(wc_parent_id, 0) != ?`).bind(
                    live.parent_id,
                    m.book_id,
                    live.parent_id
                  )
                );
              }
              m.wc_live_stock = live.manage_stock
                ? live.stock_quantity
                : live.stock_status === 'outofstock'
                  ? 0
                  : live.stock_quantity;
              m.wc_stock_status = live.stock_status;
            }
          }
          if (parentUpdateStmts.length) {
            await env.DB.batch(parentUpdateStmts).catch(() => {});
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

    let query = `SELECT id, title, stock, wc_product_id, wc_parent_id FROM books WHERE is_active = 1 AND wc_product_id IS NOT NULL AND wc_product_id > 0`;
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
        book_id: b.id,
        title: b.title,
        wc_product_id: wcId,
        wc_parent_id: b.wc_parent_id ? Number(b.wc_parent_id) : null,
        stock_quantity: Math.max(0, Math.round(Number(b.stock || 0))),
      });
    }
    const targets = Array.from(targetMap.values());

    if (!targets.length) {
      return json({ error: 'No mapped books with WC Product ID found to push.' }, 400);
    }

    const simpleTargets = targets.filter((t) => !t.wc_parent_id);
    const variationTargets = targets.filter((t) => t.wc_parent_id > 0);
    const headers = makeAuthHeaders(cfg);

    let updatedCount = 0;
    const errors = [];
    const itemResults = [];
    const parentCacheStmts = [];

    // 1. Push simple products via /products/batch (with automatic variation fallback)
    const CHUNK = 50;
    for (let i = 0; i < simpleTargets.length; i += CHUNK) {
      const slice = simpleTargets.slice(i, i + CHUNK);
      const batchPayload = slice.map((t) => ({
        id: t.wc_product_id,
        manage_stock: true,
        stock_quantity: t.stock_quantity,
      }));
      const res = await fetch(`${cfg.storeUrl}/wp-json/wc/v3/products/batch`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ update: batchPayload }),
      });

      const { data, snippet } = await safeParseJsonResponse(res);
      if (!res.ok) {
        return json(
          {
            error: data?.message || `WooCommerce API error (${res.status})${snippet ? `: ${snippet}` : ''}`,
            wc_status: res.status,
            wc_code: data?.code || '',
          },
          502
        );
      }

      const updated = Array.isArray(data?.update) ? data.update : [];
      for (let idx = 0; idx < slice.length; idx++) {
        const target = slice[idx];
        const respItem = updated.find((u) => Number(u.id) === target.wc_product_id) || updated[idx];

        if (respItem?.error) {
          const errMsg = String(respItem.error.message || 'Update failed');
          if (/variation/i.test(errMsg)) {
            const parentId = await resolveVariationParentId(cfg, target.wc_product_id);
            if (parentId) {
              parentCacheStmts.push(
                env.DB.prepare(`UPDATE books SET wc_parent_id = ? WHERE id = ?`).bind(
                  parentId,
                  target.book_id
                )
              );
              const varRes = await pushSingleVariationStock(
                cfg,
                parentId,
                target.wc_product_id,
                target.stock_quantity
              );
              if (varRes.ok) {
                updatedCount++;
                itemResults.push({
                  book_id: target.book_id,
                  wc_product_id: target.wc_product_id,
                  wc_parent_id: parentId,
                  title: target.title,
                  status: 'succeeded',
                  route: `/products/${parentId}/variations/${target.wc_product_id}`,
                  message: `Updated via variation endpoint (parent #${parentId})`,
                });
                continue;
              }
              errors.push({
                wc_product_id: target.wc_product_id,
                title: target.title,
                message: varRes.message,
              });
              itemResults.push({
                book_id: target.book_id,
                wc_product_id: target.wc_product_id,
                wc_parent_id: parentId,
                title: target.title,
                status: 'failed',
                route: `/products/${parentId}/variations/${target.wc_product_id}`,
                message: varRes.message,
              });
              continue;
            }
          }

          errors.push({
            wc_product_id: target.wc_product_id,
            title: target.title,
            message: errMsg,
          });
          itemResults.push({
            book_id: target.book_id,
            wc_product_id: target.wc_product_id,
            wc_parent_id: null,
            title: target.title,
            status: 'failed',
            route: `/products/${target.wc_product_id}`,
            message: errMsg,
          });
        } else {
          updatedCount++;
          itemResults.push({
            book_id: target.book_id,
            wc_product_id: target.wc_product_id,
            wc_parent_id: null,
            title: target.title,
            status: 'succeeded',
            route: `/products/${target.wc_product_id}`,
            message: 'Updated as simple product',
          });
        }
      }
    }

    // 2. Push known variations via /products/<parent_id>/variations/<id>
    for (const target of variationTargets) {
      const varRes = await pushSingleVariationStock(
        cfg,
        target.wc_parent_id,
        target.wc_product_id,
        target.stock_quantity
      );
      if (varRes.ok) {
        updatedCount++;
        itemResults.push({
          book_id: target.book_id,
          wc_product_id: target.wc_product_id,
          wc_parent_id: target.wc_parent_id,
          title: target.title,
          status: 'succeeded',
          route: `/products/${target.wc_parent_id}/variations/${target.wc_product_id}`,
          message: `Updated via variation endpoint (parent #${target.wc_parent_id})`,
        });
      } else {
        errors.push({
          wc_product_id: target.wc_product_id,
          title: target.title,
          message: varRes.message,
        });
        itemResults.push({
          book_id: target.book_id,
          wc_product_id: target.wc_product_id,
          wc_parent_id: target.wc_parent_id,
          title: target.title,
          status: 'failed',
          route: `/products/${target.wc_parent_id}/variations/${target.wc_product_id}`,
          message: varRes.message,
        });
      }
    }

    if (parentCacheStmts.length) {
      await env.DB.batch(parentCacheStmts).catch(() => {});
    }

    return json({
      ok: true,
      pushed_count: updatedCount,
      error_count: errors.length,
      errors,
      results: itemResults,
    });
  } catch (err) {
    return json({ error: 'Failed to push stock to WooCommerce', details: err.message }, 500);
  }
}
