/**
 * Modular data provider for the role-scoped Seller Dashboard.
 * Supports seamless swapping between live Cloudflare D1 API endpoints and
 * structured mock/fixture data (via window.KITAB_USE_MOCK_SELLER = true).
 */
(function initKitabSellerData(global) {
  const SELLER_DASHBOARD_FIXTURE = {
    seller: {
      id: 101,
      name: 'Ahmed Book Corporation - Aqeel Ahmed',
      urdu_name: 'احمد بک کارپوریشن — عقیل احمد',
      city: 'Lahore',
      phone: '0300-4123456',
      email: 'aqeel@ahmedbooks.pk',
      address: 'Urdu Bazar, Lahore',
      default_discount: 40,
      opening_balance: 15000,
      credit_limit: 50000,
      enforce_credit_limit: 1,
    },
    summary: {
      from_date: '',
      to_date: '',
      opening_balance: 15000,
      invoiced_amount: 54000,
      amount_received: 12000,
      payments_total: 12000,
      book_credits_total: 0,
      balance_due: 57000,
      all_time_opening_balance: 15000,
      all_time_invoiced: 54000,
      all_time_received: 12000,
      all_time_balance_due: 57000,
      unused_credits: 0,
      credit_limit: 50000,
      enforce_credit_limit: true,
      over_credit_limit: true,
    },
    invoices: [
      {
        id: 301,
        invoice_no: 'PO-20261127-556',
        seller_id: 101,
        order_date: '2026-11-27',
        due_date: '2027-02-25',
        status: 'Approved',
        invoice_status: 'Sent',
        status_detail: 'Approved • Due 2027-02-25',
        total_quantity: 12,
        grand_total: 24000,
        amount_paid: 0,
        balance_due: 24000,
        linked_record_id: 201,
      },
    ],
    payments: [
      {
        id: 401,
        seller_id: 101,
        order_id: null,
        receipt_no: 'RCPT-104',
        payment_date: '2026-11-20',
        amount: 12000,
        payment_method: 'Bank Transfer',
        notes: 'Meezan Bank transfer ref #88412',
        seller_name: 'Ahmed Book Corporation - Aqeel Ahmed',
        seller_urdu_name: 'احمد بک کارپوریشن — عقیل احمد',
        seller_city: 'Lahore',
        order_invoice_no: null,
      },
    ],
    khata_records: [
      {
        id: 200,
        seller_id: 101,
        month_label: 'November 2026',
        record_date: '2026-11-12',
        record_type: 'Sale',
        total_copies: 15,
        grand_total: 30000,
        notes: 'Monthly consignment settlement',
      },
    ],
    top_books: [
      {
        book_id: 1,
        title: 'Divine Governance of the Human Kingdom',
        publisher: 'Ibn al-Arabi Foundation',
        language: 'en',
        total_copies: 12,
        net_value: 21600,
      },
      {
        book_id: 4,
        title: 'Kitab al-Isra — ابن العربی کی روحانی معراج',
        publisher: 'Ibn al-Arabi Foundation',
        language: 'ur',
        total_copies: 8,
        net_value: 19200,
      },
      {
        book_id: 3,
        title: 'Tarjuman al-Ashwaq',
        publisher: 'Ibn al-Arabi Foundation',
        language: 'en',
        total_copies: 7,
        net_value: 6300,
      },
    ],
    statement_rows: [
      {
        date: '2026-11-01',
        transaction_type: '***Opening Balance***',
        details: '',
        debit: 15000,
        credit: 0,
        balance: 15000,
        ref_kind: 'opening',
        ref_id: 0,
      },
      {
        date: '2026-11-12',
        ref_kind: 'record',
        ref_id: 200,
        transaction_type: 'Direct Sale',
        reference_label: 'Khata - November 2026 #200',
        month_label: 'November 2026',
        copies: 15,
        details: 'Ledger #200 (November 2026) — Monthly consignment settlement',
        debit: 30000,
        credit: 0,
        balance: 45000,
      },
      {
        date: '2026-11-20',
        ref_kind: 'payment',
        ref_id: 401,
        transaction_type: 'Payment Received',
        reference_label: 'Receipt #RCPT-104',
        month_label: '',
        copies: 0,
        details: '#RCPT-104 Bank Transfer — Meezan Bank transfer ref #88412',
        debit: 0,
        credit: 12000,
        balance: 33000,
      },
      {
        date: '2026-11-27',
        ref_kind: 'order',
        ref_id: 301,
        transaction_type: 'Invoice',
        reference_label: 'PO #PO-20261127-556',
        month_label: '',
        copies: 12,
        details: 'PO-20261127-556 — Due 2027-02-25',
        debit: 24000,
        credit: 0,
        balance: 57000,
      },
    ],
  };

  function isMockEnabled() {
    return Boolean(global.KITAB_USE_MOCK_SELLER);
  }

  function filterFixtureByDates(from, to) {
    const clone = JSON.parse(JSON.stringify(SELLER_DASHBOARD_FIXTURE));
    const start = String(from || '').trim();
    const end = String(to || '').trim();
    if (!start && !end) return clone;

    let opening = Number(clone.seller.opening_balance || 0);
    const events = clone.statement_rows.filter((r) => r.ref_kind !== 'opening');
    const inRange = [];
    let debits = 0;
    let credits = 0;

    events.forEach((ev) => {
      if (start && ev.date < start) {
        opening += Number(ev.debit || 0) - Number(ev.credit || 0);
        return;
      }
      if (end && ev.date > end) return;
      debits += Number(ev.debit || 0);
      credits += Number(ev.credit || 0);
      inRange.push(ev);
    });

    let running = opening;
    const rows = [
      {
        date: start || '2026-11-01',
        transaction_type: '***Opening Balance***',
        details: '',
        debit: opening > 0 ? opening : 0,
        credit: opening < 0 ? Math.abs(opening) : 0,
        balance: running,
        ref_kind: 'opening',
        ref_id: 0,
      },
    ];
    inRange.forEach((ev) => {
      running += Number(ev.debit || 0) - Number(ev.credit || 0);
      rows.push({ ...ev, balance: running });
    });

    clone.summary.from_date = start;
    clone.summary.to_date = end;
    clone.summary.opening_balance = opening;
    clone.summary.invoiced_amount = debits;
    clone.summary.amount_received = credits;
    clone.summary.balance_due = running;
    clone.statement_rows = rows;
    return clone;
  }

  const KitabSellerData = {
    FIXTURE: SELLER_DASHBOARD_FIXTURE,

    setMockMode(enabled) {
      global.KITAB_USE_MOCK_SELLER = Boolean(enabled);
    },

    async fetchDashboard({ sellerId, from = '', to = '', isAdmin = false, apiFetch }) {
      if (isMockEnabled()) {
        return filterFixtureByDates(from, to);
      }
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);

      if (isAdmin) {
        params.set('seller_id', String(sellerId));
        return apiFetch(`/api/statement?${params.toString()}`);
      }

      // Seller session: never pass seller_id from client; server derives sellerId from session cookie
      const qs = params.toString();
      return apiFetch(`/api/seller/dashboard${qs ? `?${qs}` : ''}`);
    },

    async fetchPaymentDetail(paymentId, apiFetch) {
      if (isMockEnabled()) {
        const found = SELLER_DASHBOARD_FIXTURE.payments.find((p) => Number(p.id) === Number(paymentId));
        if (!found) throw new Error('Payment record not found.');
        return { payment: { ...found } };
      }
      return apiFetch(`/api/payments?id=${encodeURIComponent(paymentId)}`);
    },
  };

  global.KitabSellerData = KitabSellerData;
})(window);
