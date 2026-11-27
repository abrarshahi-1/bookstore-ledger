const RESEND_API_URL = 'https://api.resend.com/emails';
const DEFAULT_FROM = 'Ibn al-Arabi Foundation <onboarding@resend.dev>';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatRs(amount) {
  const num = Math.round(Number(amount) || 0);
  return `Rs ${num.toLocaleString('en-PK')}`;
}

function parseEmailList(raw) {
  if (!raw) return [];
  return String(raw)
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
}

function uniqueEmails(list) {
  const seen = new Set();
  const out = [];
  for (const email of list) {
    const key = email.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(email);
    }
  }
  return out;
}

async function sendResendEmail(env, { to, subject, html, text }) {
  const recipients = uniqueEmails(Array.isArray(to) ? to : parseEmailList(to));
  if (!recipients.length) {
    return { sent: false, skipped: true, reason: 'No valid recipient email address.' };
  }

  const apiKey = String(env?.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    console.warn(`[email] Skipped "${subject}" — RESEND_API_KEY is not configured.`);
    return { sent: false, skipped: true, reason: 'RESEND_API_KEY not configured.' };
  }

  const from = String(env?.EMAIL_FROM || DEFAULT_FROM).trim() || DEFAULT_FROM;

  try {
    const res = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: recipients,
        subject,
        html,
        text,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const errMsg = data?.message || data?.error || `HTTP ${res.status}`;
      console.error(`[email] Resend API error for "${subject}":`, errMsg);
      return { sent: false, error: errMsg, to: recipients };
    }

    return { sent: true, id: data?.id || null, to: recipients };
  } catch (err) {
    console.error(`[email] Network error sending "${subject}":`, err?.message || err);
    return { sent: false, error: err?.message || 'Network error', to: recipients };
  }
}

function buildItemsHtmlTable(items, qtyKey = 'quantity') {
  const rowsHtml = (items || [])
    .map((item, idx) => {
      const qty = Number(item[qtyKey] ?? item.copies ?? item.quantity ?? 0);
      const unitPrice = formatRs(item.unit_price);
      const disc = `${Number(item.discount_percent || 0)}%`;
      const netPrice = formatRs(item.discounted_price);
      const lineTotal = formatRs(item.line_total);
      return `
        <tr>
          <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;color:#6b7280;">${idx + 1}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#111827;">${escapeHtml(item.title || `Book #${item.book_id}`)}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:right;">${qty}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:right;">${unitPrice}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:right;">${disc}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:right;">${netPrice}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:right;font-weight:600;">${lineTotal}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <table style="width:100%;border-collapse:collapse;margin-top:14px;font-size:13px;">
      <thead>
        <tr style="background:#f9fafb;border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;">
          <th style="padding:8px 10px;text-align:left;color:#4b5563;">#</th>
          <th style="padding:8px 10px;text-align:left;color:#4b5563;">Book Title</th>
          <th style="padding:8px 10px;text-align:right;color:#4b5563;">Qty</th>
          <th style="padding:8px 10px;text-align:right;color:#4b5563;">Retail</th>
          <th style="padding:8px 10px;text-align:right;color:#4b5563;">Disc</th>
          <th style="padding:8px 10px;text-align:right;color:#4b5563;">Net</th>
          <th style="padding:8px 10px;text-align:right;color:#4b5563;">Total</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}

function buildItemsTextLines(items, qtyKey = 'quantity') {
  return (items || [])
    .map((item, idx) => {
      const qty = Number(item[qtyKey] ?? item.copies ?? item.quantity ?? 0);
      return `${idx + 1}. ${item.title || `Book #${item.book_id}`} — Qty: ${qty}, Net: ${formatRs(item.discounted_price)}, Total: ${formatRs(item.line_total)}`;
    })
    .join('\n');
}

function wrapEmailLayout(title, subtitle, bodyHtml) {
  return `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:680px;margin:0 auto;padding:24px;color:#111827;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;">
      <div style="border-bottom:2px solid #1f2937;padding-bottom:12px;margin-bottom:16px;">
        <h2 style="margin:0;font-size:18px;color:#111827;">${escapeHtml(title)}</h2>
        <p style="margin:4px 0 0;font-size:13px;color:#6b7280;">${escapeHtml(subtitle)}</p>
      </div>
      ${bodyHtml}
      <p style="margin-top:24px;padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;">
        Sent automatically by Bookstore Ledger.
      </p>
    </div>
  `;
}

async function notifyAdminAndSeller(env, { sellerEmail, subject, html, text }) {
  const adminEmails = parseEmailList(env?.ADMIN_EMAIL);
  const sellerEmails = parseEmailList(sellerEmail);

  const [adminResult, sellerResult] = await Promise.all([
    sendResendEmail(env, { to: adminEmails, subject, html, text }),
    sendResendEmail(env, { to: sellerEmails, subject, html, text }),
  ]);

  return {
    admin: adminResult,
    seller: sellerResult,
  };
}

/**
 * Sends email notifications to both Admin and Seller for a purchase order lifecycle event.
 * @param {object} env - Cloudflare Pages environment bindings
 * @param {{ event: 'submitted'|'approved'|'cancelled', order: object, items: Array }} params
 */
export async function sendPurchaseOrderEmails(env, { event, order, items }) {
  const eventLabels = {
    submitted: {
      badge: 'Submitted (Pending Approval)',
      subjectPrefix: 'New Purchase Order',
    },
    approved: {
      badge: 'Approved & Posted to Ledger',
      subjectPrefix: 'Purchase Order Approved',
    },
    cancelled: {
      badge: 'Cancelled',
      subjectPrefix: 'Purchase Order Cancelled',
    },
  };
  const meta = eventLabels[event] || eventLabels.submitted;
  const totalQty = (items || []).reduce((sum, i) => sum + Number(i.quantity || 0), 0);
  const subject = `${meta.subjectPrefix} #${order.invoice_no} — ${order.seller_name} (${formatRs(order.grand_total)})`;

  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:14px;">
      <strong>Status:</strong> ${escapeHtml(meta.badge)}
    </p>
    <table style="width:100%;font-size:13px;border-collapse:collapse;margin-bottom:8px;">
      <tr><td style="padding:4px 0;color:#6b7280;width:130px;">Invoice No:</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(order.invoice_no)}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Seller:</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(order.seller_name)}${order.seller_city ? ` (${escapeHtml(order.seller_city)})` : ''}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Order Date:</td><td style="padding:4px 0;">${escapeHtml(order.order_date)}</td></tr>
      ${order.due_date ? `<tr><td style="padding:4px 0;color:#6b7280;">Due Date:</td><td style="padding:4px 0;">${escapeHtml(order.due_date)}</td></tr>` : ''}
      <tr><td style="padding:4px 0;color:#6b7280;">Total Copies:</td><td style="padding:4px 0;">${totalQty}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Grand Total:</td><td style="padding:4px 0;font-weight:700;font-size:15px;">${formatRs(order.grand_total)}</td></tr>
      ${order.notes ? `<tr><td style="padding:4px 0;color:#6b7280;">Notes:</td><td style="padding:4px 0;">${escapeHtml(order.notes)}</td></tr>` : ''}
    </table>
    ${buildItemsHtmlTable(items, 'quantity')}
  `;

  const html = wrapEmailLayout(
    `${meta.subjectPrefix} — #${order.invoice_no}`,
    `Ibn al-Arabi Foundation • ${order.seller_name}`,
    bodyHtml
  );

  const text = [
    `${meta.subjectPrefix} #${order.invoice_no}`,
    `Status: ${meta.badge}`,
    `Seller: ${order.seller_name}${order.seller_city ? ` (${order.seller_city})` : ''}`,
    `Order Date: ${order.order_date}`,
    order.due_date ? `Due Date: ${order.due_date}` : null,
    `Total Copies: ${totalQty}`,
    `Grand Total: ${formatRs(order.grand_total)}`,
    order.notes ? `Notes: ${order.notes}` : null,
    '',
    'Items:',
    buildItemsTextLines(items, 'quantity'),
  ]
    .filter((line) => line !== null)
    .join('\n');

  return notifyAdminAndSeller(env, {
    sellerEmail: order.seller_email,
    subject,
    html,
    text,
  });
}

/**
 * Sends email notifications to both Admin and Seller when a new monthly Sale order is concluded.
 * @param {object} env - Cloudflare Pages environment bindings
 * @param {{ record: object, items: Array }} params
 */
export async function sendMonthlySaleOrderEmails(env, { record, items }) {
  const totalCopies = (items || []).reduce((sum, i) => sum + Number(i.copies || 0), 0);
  const subject = `Monthly Sale Order Concluded (${record.month_label}) — ${record.seller_name} (${formatRs(record.grand_total)})`;

  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:14px;">
      A new monthly sale order has been recorded and concluded.
    </p>
    <table style="width:100%;font-size:13px;border-collapse:collapse;margin-bottom:8px;">
      <tr><td style="padding:4px 0;color:#6b7280;width:130px;">Month / Period:</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(record.month_label)}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Record Date:</td><td style="padding:4px 0;">${escapeHtml(record.record_date)}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Seller:</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(record.seller_name)}${record.seller_city ? ` (${escapeHtml(record.seller_city)})` : ''}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Record ID:</td><td style="padding:4px 0;">#${record.id}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Total Copies:</td><td style="padding:4px 0;">${totalCopies}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Grand Total:</td><td style="padding:4px 0;font-weight:700;font-size:15px;">${formatRs(record.grand_total)}</td></tr>
      ${record.notes ? `<tr><td style="padding:4px 0;color:#6b7280;">Notes:</td><td style="padding:4px 0;">${escapeHtml(record.notes)}</td></tr>` : ''}
    </table>
    ${buildItemsHtmlTable(items, 'copies')}
  `;

  const html = wrapEmailLayout(
    `Monthly Sale Order — ${record.month_label}`,
    `Seller: ${record.seller_name}`,
    bodyHtml
  );

  const text = [
    `Monthly Sale Order Concluded (${record.month_label})`,
    `Record ID: #${record.id}`,
    `Seller: ${record.seller_name}${record.seller_city ? ` (${record.seller_city})` : ''}`,
    `Record Date: ${record.record_date}`,
    `Total Copies: ${totalCopies}`,
    `Grand Total: ${formatRs(record.grand_total)}`,
    record.notes ? `Notes: ${record.notes}` : null,
    '',
    'Items:',
    buildItemsTextLines(items, 'copies'),
  ]
    .filter((line) => line !== null)
    .join('\n');

  return notifyAdminAndSeller(env, {
    sellerEmail: record.seller_email,
    subject,
    html,
    text,
  });
}
