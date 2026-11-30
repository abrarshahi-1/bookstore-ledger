import { ensureSellerFinanceSchema, json, requireAdmin, requireAuth } from '../../lib/auth.js';
import { todayISO } from '../../lib/finance.js';

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAuth(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureSellerFinanceSchema(env.DB);

    const url = new URL(request.url);
    const idParam = url.searchParams.get('id');

    if (idParam !== null) {
      const id = Number(idParam);
      if (!Number.isInteger(id) || id <= 0) {
        return json({ error: 'Valid payment ID is required.' }, 400);
      }
      const payment = await env.DB.prepare(
        `SELECT
           p.id, p.seller_id, p.order_id, p.receipt_no, p.payment_date, p.amount,
           p.payment_method, p.notes, p.created_at,
           s.name AS seller_name, s.urdu_name AS seller_urdu_name, s.city AS seller_city,
           po.invoice_no AS order_invoice_no
         FROM seller_payments p
         JOIN sellers s ON s.id = p.seller_id
         LEFT JOIN purchase_orders po ON po.id = p.order_id
         WHERE p.id = ?`
      )
        .bind(id)
        .first();

      if (!payment) {
        return json({ error: 'Payment record not found.' }, 404);
      }
      if (
        auth.user.role === 'seller' &&
        Number(payment.seller_id) !== Number(auth.user.seller_id)
      ) {
        return json({ error: 'Access denied. You can only view your own payment records.' }, 403);
      }
      return json({ payment });
    }

    const clauses = [];
    const params = [];

    if (auth.user.role === 'seller') {
      if (url.searchParams.has('seller_id')) {
        const paramId = Number(url.searchParams.get('seller_id'));
        if (paramId !== Number(auth.user.seller_id)) {
          return json({ error: 'Access denied. You can only view your own payments.' }, 403);
        }
      }
      clauses.push('p.seller_id = ?');
      params.push(Number(auth.user.seller_id));
    } else {
      const sellerIdParam = url.searchParams.get('seller_id');
      if (sellerIdParam && Number(sellerIdParam) > 0) {
        clauses.push('p.seller_id = ?');
        params.push(Number(sellerIdParam));
      }
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { results } = await env.DB.prepare(
      `SELECT
         p.id, p.seller_id, p.order_id, p.receipt_no, p.payment_date, p.amount,
         p.payment_method, p.notes, p.created_at,
         s.name AS seller_name, s.urdu_name AS seller_urdu_name,
         po.invoice_no AS order_invoice_no
       FROM seller_payments p
       JOIN sellers s ON s.id = p.seller_id
       LEFT JOIN purchase_orders po ON po.id = p.order_id
       ${whereSql}
       ORDER BY p.payment_date DESC, p.id DESC`
    )
      .bind(...params)
      .all();

    return json({ payments: results || [] });
  } catch (err) {
    return json({ error: 'Failed to load payments', details: err.message }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureSellerFinanceSchema(env.DB);

    const body = await request.json();
    const sellerId = Number(body.seller_id);
    const orderId = body.order_id ? Number(body.order_id) : null;
    const receiptNo = String(body.receipt_no || '').trim();
    const paymentDate = String(body.payment_date || todayISO()).trim() || todayISO();
    const amount = Math.round(Number(body.amount) || 0);
    const paymentMethod = String(body.payment_method || 'Cash').trim() || 'Cash';
    const notes = String(body.notes || '').trim();

    if (!Number.isInteger(sellerId) || sellerId <= 0) {
      return json({ error: 'Please select a valid seller.' }, 400);
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return json({ error: 'Payment amount must be greater than zero.' }, 400);
    }

    const seller = await env.DB.prepare('SELECT id FROM sellers WHERE id = ?').bind(sellerId).first();
    if (!seller) {
      return json({ error: 'Seller not found.' }, 404);
    }

    if (orderId !== null) {
      if (!Number.isInteger(orderId) || orderId <= 0) {
        return json({ error: 'Invalid invoice/order ID.' }, 400);
      }
      const order = await env.DB.prepare(
        'SELECT id, seller_id, status FROM purchase_orders WHERE id = ?'
      )
        .bind(orderId)
        .first();
      if (!order || Number(order.seller_id) !== sellerId) {
        return json({ error: 'Selected invoice does not belong to this seller.' }, 400);
      }
      if (order.status !== 'Approved') {
        return json({ error: 'Payments can only be linked to approved invoices.' }, 400);
      }
    }

    const insertRes = await env.DB.prepare(
      `INSERT INTO seller_payments (seller_id, order_id, receipt_no, payment_date, amount, payment_method, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(sellerId, orderId, receiptNo, paymentDate, amount, paymentMethod, notes)
      .run();

    const payment = await env.DB.prepare(
      `SELECT
         p.id, p.seller_id, p.order_id, p.receipt_no, p.payment_date, p.amount,
         p.payment_method, p.notes, p.created_at,
         s.name AS seller_name,
         po.invoice_no AS order_invoice_no
       FROM seller_payments p
       JOIN sellers s ON s.id = p.seller_id
       LEFT JOIN purchase_orders po ON po.id = p.order_id
       WHERE p.id = ?`
    )
      .bind(insertRes.meta.last_row_id)
      .first();

    return json({ payment }, 201);
  } catch (err) {
    return json({ error: 'Failed to record payment', details: err.message }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  try {
    const auth = await requireAdmin(request, env);
    if (auth.errorResponse) return auth.errorResponse;
    await ensureSellerFinanceSchema(env.DB);

    const url = new URL(request.url);
    const id = Number(url.searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return json({ error: 'Valid payment ID is required.' }, 400);
    }

    await env.DB.prepare('DELETE FROM seller_payments WHERE id = ?').bind(id).run();
    return json({ deleted: true, id });
  } catch (err) {
    return json({ error: 'Failed to delete payment', details: err.message }, 500);
  }
}
