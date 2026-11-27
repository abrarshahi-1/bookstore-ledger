/* ==========================================================================
   KitabLedger Frontend Application (Vanilla ES6+, Zero Dependencies)
   ========================================================================== */

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const URDU_REGEX = /[پٹچڈڑژکگںہھےی]/;

const state = {
  activeView: 'builder',
  sellers: [],
  books: [],
  builder: {
    editingId: null,
    rows: [], // { uid, book_id, publisher, title, language, copies, item_date, unit_price, discount_percent, discounted_price, line_total }
  },
  autocomplete: {
    matches: [],
    activeIndex: -1,
  },
  catalog: {
    editingBookId: null,
  },
  ledgers: {
    records: [],
    sellerSummaries: [],
    activeDetail: null, // { record, items }
  },
};

// -------------------- Utilities --------------------

function escapeHtml(str) {
  return String(str ?? '')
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

function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function currentMonthLabel() {
  return new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function getTextFormatting(text, languageHint = '') {
  const str = String(text || '');
  const isRtl = RTL_REGEX.test(str);
  if (!isRtl) {
    return { dir: 'ltr', cls: '' };
  }
  if (languageHint === 'ar' && !URDU_REGEX.test(str)) {
    return { dir: 'rtl', cls: 'font-arabic' };
  }
  if (languageHint === 'ur' || URDU_REGEX.test(str)) {
    return { dir: 'rtl', cls: 'font-urdu' };
  }
  return { dir: 'rtl', cls: 'font-arabic' };
}

function applyAutoDir(inputEl) {
  const { dir, cls } = getTextFormatting(inputEl.value);
  inputEl.setAttribute('dir', dir);
  inputEl.classList.remove('font-urdu', 'font-arabic');
  if (cls) inputEl.classList.add(cls);
}

function calcDiscountPrice(price, discountPercent) {
  const p = Math.max(0, Math.round(Number(price) || 0));
  const d = Math.min(100, Math.max(0, Number(discountPercent) || 0));
  return Math.round(p * (1 - d / 100));
}

function showToast(message, type = 'default') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3600);
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

// -------------------- Navigation --------------------

function switchView(viewName, updateHash = true) {
  const valid = ['builder', 'catalog', 'ledgers'];
  const target = valid.includes(viewName) ? viewName : 'builder';
  state.activeView = target;

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const isActive = btn.dataset.view === target;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });

  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('hidden', sec.id !== `view-${target}`);
    sec.classList.toggle('active', sec.id === `view-${target}`);
  });

  if (updateHash) {
    const hashPath = target === 'builder' ? '#/' : `#/${target}`;
    if (window.location.hash !== hashPath) {
      history.replaceState(null, '', hashPath);
    }
  }

  if (target === 'catalog') {
    renderCatalogTable();
  } else if (target === 'ledgers') {
    loadLedgers();
  }
}

function resolveInitialView() {
  const hash = window.location.hash.replace(/^#\/?/, '').trim();
  const path = window.location.pathname.replace(/^\/+/, '').trim();
  if (hash === 'catalog' || path === 'catalog') return 'catalog';
  if (hash === 'ledgers' || path === 'ledgers') return 'ledgers';
  return 'builder';
}

// -------------------- Data Loading --------------------

async function loadSellers() {
  const data = await apiFetch('/api/sellers');
  state.sellers = data.sellers || [];
  renderSellerDropdowns();
}

async function loadBooks() {
  const data = await apiFetch('/api/books');
  state.books = data.books || [];
  renderCatalogTable();
}

async function loadLedgers() {
  const sellerId = document.getElementById('ledger-seller-filter').value;
  const month = document.getElementById('ledger-month-filter').value.trim();
  const type = document.getElementById('ledger-type-filter').value;

  const params = new URLSearchParams();
  if (sellerId) params.set('seller_id', sellerId);
  if (month) params.set('month', month);
  if (type) params.set('type', type);

  const query = params.toString() ? `?${params.toString()}` : '';
  const data = await apiFetch(`/api/records${query}`);
  state.ledgers.records = data.records || [];
  state.ledgers.sellerSummaries = data.seller_summaries || [];
  renderSellerSummaries();
  renderLedgersTable();
}

// -------------------- Seller Helpers & Modals --------------------

function getSelectedBuilderSeller() {
  const id = Number(document.getElementById('builder-seller').value);
  return state.sellers.find((s) => s.id === id) || null;
}

function renderSellerDropdowns() {
  const builderSelect = document.getElementById('builder-seller');
  const ledgerSelect = document.getElementById('ledger-seller-filter');
  const prevBuilderVal = builderSelect.value;
  const prevLedgerVal = ledgerSelect.value;

  const optionsHtml = state.sellers
    .map((s) => {
      const label = s.urdu_name ? `${s.name} — ${s.urdu_name}` : s.name;
      return `<option value="${s.id}">${escapeHtml(label)}</option>`;
    })
    .join('');

  builderSelect.innerHTML = `<option value="">-- Select Seller --</option>${optionsHtml}`;
  ledgerSelect.innerHTML = `<option value="">All Sellers</option>${optionsHtml}`;

  if (prevBuilderVal && state.sellers.some((s) => String(s.id) === String(prevBuilderVal))) {
    builderSelect.value = prevBuilderVal;
  } else if (state.sellers.length && !builderSelect.value) {
    builderSelect.value = String(state.sellers[0].id);
  }

  if (prevLedgerVal && state.sellers.some((s) => String(s.id) === String(prevLedgerVal))) {
    ledgerSelect.value = prevLedgerVal;
  }

  updateSellerMetaHint();
}

function updateSellerMetaHint() {
  const hint = document.getElementById('seller-meta-hint');
  const seller = getSelectedBuilderSeller();
  if (!seller) {
    hint.textContent = '';
    return;
  }
  const parts = [`Default Discount: ${seller.default_discount}%`];
  if (seller.city) parts.push(`City: ${seller.city}`);
  if (seller.phone) parts.push(`Phone: ${seller.phone}`);
  hint.textContent = parts.join(' • ');
}

function openSellerModal(seller = null) {
  document.getElementById('seller-modal-title').textContent = seller ? 'Edit Seller' : 'Add New Seller';
  document.getElementById('seller-form-id').value = seller ? seller.id : '';
  document.getElementById('seller-name').value = seller ? seller.name : '';
  document.getElementById('seller-urdu-name').value = seller ? seller.urdu_name : '';
  document.getElementById('seller-city').value = seller ? seller.city : '';
  document.getElementById('seller-discount').value = seller ? seller.default_discount : 25;
  document.getElementById('seller-phone').value = seller ? seller.phone : '';

  document.getElementById('seller-modal').classList.remove('hidden');
  document.getElementById('seller-name').focus();
}

function renderManageSellersModal() {
  const tbody = document.getElementById('manage-sellers-tbody');
  if (!state.sellers.length) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="6">No sellers found.</td></tr>';
    return;
  }

  tbody.innerHTML = state.sellers
    .map((s) => {
      const urFmt = getTextFormatting(s.urdu_name, 'ur');
      return `
        <tr>
          <td><strong>${escapeHtml(s.name)}</strong></td>
          <td dir="${urFmt.dir}" class="${urFmt.cls}">${escapeHtml(s.urdu_name || '—')}</td>
          <td>${escapeHtml(s.city || '—')}</td>
          <td class="num-cell">${s.default_discount}%</td>
          <td class="num">${escapeHtml(s.phone || '—')}</td>
          <td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-edit-seller="${s.id}">Edit</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-delete-seller="${s.id}">Delete</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

// -------------------- View 1: Monthly Record Builder --------------------

function createRowFromBook(book, overrides = {}) {
  const seller = getSelectedBuilderSeller();
  const defaultDisc =
    overrides.discount_percent !== undefined
      ? Number(overrides.discount_percent)
      : seller
      ? Number(seller.default_discount)
      : 25;
  const unitPrice =
    overrides.unit_price !== undefined ? Math.round(Number(overrides.unit_price)) : Math.round(Number(book.retail_price) || 0);
  const copies = overrides.copies !== undefined ? Math.max(1, Math.round(Number(overrides.copies))) : 1;
  const itemDate = overrides.item_date || document.getElementById('builder-date').value || todayISO();
  const discountedPrice = calcDiscountPrice(unitPrice, defaultDisc);

  return {
    uid: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    book_id: book.id,
    publisher: book.publisher || '',
    title: book.title || '',
    language: book.language || 'ur',
    copies,
    item_date: itemDate,
    unit_price: unitPrice,
    discount_percent: defaultDisc,
    discounted_price: discountedPrice,
    line_total: discountedPrice * copies,
  };
}

function addBookToBuilder(book) {
  const row = createRowFromBook(book);
  state.builder.rows.push(row);
  renderBuilderTable();
  const input = document.getElementById('book-search-input');
  input.value = '';
  applyAutoDir(input);
  closeAutocomplete();
  input.focus();
}

function recalculateRow(row) {
  row.copies = Math.max(1, Math.round(Number(row.copies) || 1));
  row.unit_price = Math.max(0, Math.round(Number(row.unit_price) || 0));
  row.discount_percent = Math.min(100, Math.max(0, Number(row.discount_percent) || 0));
  row.discounted_price = calcDiscountPrice(row.unit_price, row.discount_percent);
  row.line_total = row.discounted_price * row.copies;
}

function updateBuilderTotals() {
  let totalCopies = 0;
  let grandTotal = 0;
  for (const r of state.builder.rows) {
    totalCopies += r.copies;
    grandTotal += r.line_total;
  }
  document.getElementById('builder-total-copies').textContent = totalCopies.toLocaleString('en-PK');
  document.getElementById('builder-grand-total').textContent = formatRs(grandTotal);
}

function renderBuilderTable() {
  const tbody = document.getElementById('builder-tbody');

  if (!state.builder.rows.length) {
    tbody.innerHTML = `
      <tr class="empty-row">
        <td colspan="10">No books added yet. Search above to insert your first line item.</td>
      </tr>
    `;
    updateBuilderTotals();
    return;
  }

  tbody.innerHTML = state.builder.rows
    .map((row, idx) => {
      const pubFmt = getTextFormatting(row.publisher, row.language);
      const titleFmt = getTextFormatting(row.title, row.language);

      return `
        <tr data-uid="${row.uid}">
          <td class="col-num">${idx + 1}</td>
          <td dir="${pubFmt.dir}" class="${pubFmt.cls}">${escapeHtml(row.publisher || '—')}</td>
          <td dir="${titleFmt.dir}" class="${titleFmt.cls}"><strong>${escapeHtml(row.title)}</strong></td>
          <td class="col-copies">
            <input
              type="number"
              class="control control-inline control-num"
              style="width: 68px;"
              min="1"
              step="1"
              data-field="copies"
              value="${row.copies}"
            />
          </td>
          <td class="col-date">
            <input
              type="date"
              class="control control-inline control-date"
              data-field="item_date"
              value="${escapeHtml(row.item_date)}"
            />
          </td>
          <td class="col-price">
            <input
              type="number"
              class="control control-inline control-num"
              min="0"
              step="1"
              data-field="unit_price"
              value="${row.unit_price}"
            />
          </td>
          <td class="col-disc">
            <input
              type="number"
              class="control control-inline control-num"
              style="width: 72px;"
              min="0"
              max="100"
              step="0.5"
              data-field="discount_percent"
              value="${row.discount_percent}"
            />
          </td>
          <td class="num-cell" data-cell="discounted_price">${formatRs(row.discounted_price)}</td>
          <td class="num-cell" data-cell="line_total"><strong>${formatRs(row.line_total)}</strong></td>
          <td class="col-remove">
            <button type="button" class="icon-btn btn-remove-row" data-remove-uid="${row.uid}" title="Remove row" aria-label="Remove row">
              &times;
            </button>
          </td>
        </tr>
      `;
    })
    .join('');

  updateBuilderTotals();
}

function resetBuilderToNew() {
  state.builder.editingId = null;
  state.builder.rows = [];
  document.getElementById('editing-banner').classList.add('hidden');
  document.getElementById('builder-month').value = currentMonthLabel();
  document.getElementById('builder-date').value = todayISO();
  document.getElementById('builder-type').value = 'Exchange / تبادلہ';
  document.getElementById('builder-notes').value = '';
  document.getElementById('btn-save-record').textContent = 'Save Monthly Record';
  renderBuilderTable();
}

function loadRecordIntoBuilder(record, items) {
  state.builder.editingId = record.id;
  document.getElementById('builder-seller').value = String(record.seller_id);
  updateSellerMetaHint();
  document.getElementById('builder-month').value = record.month_label;
  document.getElementById('builder-date').value = record.record_date;
  document.getElementById('builder-type').value = record.record_type;
  document.getElementById('builder-notes').value = record.notes || '';

  state.builder.rows = items.map((item) =>
    createRowFromBook(
      {
        id: item.book_id,
        title: item.title,
        publisher: item.publisher,
        language: item.language,
        retail_price: item.unit_price,
      },
      {
        copies: item.copies,
        item_date: item.item_date || record.record_date,
        unit_price: item.unit_price,
        discount_percent: item.discount_percent,
      }
    )
  );

  document.getElementById('editing-record-id').textContent = record.id;
  document.getElementById('editing-record-meta').textContent = ` — ${record.seller_name} (${record.month_label})`;
  document.getElementById('editing-banner').classList.remove('hidden');
  document.getElementById('btn-save-record').textContent = 'Update Monthly Record';

  renderBuilderTable();
  switchView('builder');
}

// -------------------- Autocomplete Book Selector --------------------

function closeAutocomplete() {
  state.autocomplete.matches = [];
  state.autocomplete.activeIndex = -1;
  document.getElementById('book-autocomplete-list').classList.add('hidden');
}

function renderAutocomplete(query) {
  const listEl = document.getElementById('book-autocomplete-list');
  const q = query.trim().toLowerCase();

  if (!q) {
    closeAutocomplete();
    return;
  }

  const matches = state.books
    .filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        (b.publisher || '').toLowerCase().includes(q)
    )
    .slice(0, 25);

  state.autocomplete.matches = matches;
  state.autocomplete.activeIndex = matches.length ? 0 : -1;

  if (!matches.length) {
    listEl.innerHTML = `
      <div class="ac-empty">
        <span>No matching book found for "<strong>${escapeHtml(query)}</strong>".</span>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-ac-quick-add">
          + Add to Catalog
        </button>
      </div>
    `;
    listEl.classList.remove('hidden');
    document.getElementById('btn-ac-quick-add').addEventListener('click', () => {
      closeAutocomplete();
      switchView('catalog');
      document.getElementById('add-book-form').classList.remove('hidden');
      const titleInput = document.getElementById('new-book-title');
      titleInput.value = query.trim();
      applyAutoDir(titleInput);
      titleInput.focus();
    });
    return;
  }

  listEl.innerHTML = matches
    .map((book, index) => {
      const titleFmt = getTextFormatting(book.title, book.language);
      const pubFmt = getTextFormatting(book.publisher, book.language);
      return `
        <div class="ac-item ${index === 0 ? 'active' : ''}" data-ac-index="${index}" role="option">
          <div class="ac-main">
            <div class="ac-title ${titleFmt.cls}" dir="${titleFmt.dir}">${escapeHtml(book.title)}</div>
            <div class="ac-publisher ${pubFmt.cls}" dir="${pubFmt.dir}">${escapeHtml(book.publisher || 'Unknown Publisher')}</div>
          </div>
          <div class="ac-meta">
            <span class="badge badge-${book.language}">${book.language.toUpperCase()}</span>
            <span class="ac-price">${formatRs(book.retail_price)}</span>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.classList.remove('hidden');
}

function highlightAutocomplete(nextIndex) {
  const { matches } = state.autocomplete;
  if (!matches.length) return;
  const bounded = (nextIndex + matches.length) % matches.length;
  state.autocomplete.activeIndex = bounded;

  const items = document.querySelectorAll('#book-autocomplete-list .ac-item');
  items.forEach((el, idx) => {
    const active = idx === bounded;
    el.classList.toggle('active', active);
    if (active) el.scrollIntoView({ block: 'nearest' });
  });
}

// -------------------- Save, Print A4 & Export CSV --------------------

async function saveBuilderRecord() {
  const sellerId = Number(document.getElementById('builder-seller').value);
  const monthLabel = document.getElementById('builder-month').value.trim();
  const recordDate = document.getElementById('builder-date').value;
  const recordType = document.getElementById('builder-type').value;
  const notes = document.getElementById('builder-notes').value.trim();

  if (!sellerId) {
    showToast('Please select a seller first.', 'error');
    return;
  }
  if (!monthLabel) {
    showToast('Please enter a Month / Period (e.g., November 2026).', 'error');
    return;
  }
  if (!recordDate) {
    showToast('Please select a date.', 'error');
    return;
  }
  if (!state.builder.rows.length) {
    showToast('Add at least one book before saving.', 'error');
    return;
  }

  const saveBtn = document.getElementById('btn-save-record');
  const prevLabel = saveBtn.textContent;
  saveBtn.disabled = true;
  saveBtn.textContent = 'Saving...';

  try {
    const payload = {
      id: state.builder.editingId || undefined,
      seller_id: sellerId,
      month_label: monthLabel,
      record_date: recordDate,
      record_type: recordType,
      notes,
      items: state.builder.rows.map((r) => ({
        book_id: r.book_id,
        copies: r.copies,
        item_date: r.item_date || recordDate,
        unit_price: r.unit_price,
        discount_percent: r.discount_percent,
      })),
    };

    const res = await apiFetch('/api/records', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    state.builder.editingId = res.record.id;
    document.getElementById('editing-record-id').textContent = res.record.id;
    document.getElementById('editing-record-meta').textContent = ` — ${res.record.seller_name} (${res.record.month_label})`;
    document.getElementById('editing-banner').classList.remove('hidden');
    saveBtn.textContent = 'Update Monthly Record';

    showToast(
      res.updated ? `Record #${res.record.id} updated successfully.` : `Record #${res.record.id} saved successfully.`,
      'success'
    );
  } catch (err) {
    saveBtn.textContent = prevLabel;
    showToast(err.message, 'error');
  } finally {
    saveBtn.disabled = false;
  }
}

function buildInvoiceDataFromBuilder() {
  const seller = getSelectedBuilderSeller();
  return {
    id: state.builder.editingId,
    seller_name: seller ? seller.name : 'Unassigned Seller',
    seller_urdu_name: seller ? seller.urdu_name : '',
    seller_city: seller ? seller.city : '',
    seller_phone: seller ? seller.phone : '',
    month_label: document.getElementById('builder-month').value.trim() || currentMonthLabel(),
    record_date: document.getElementById('builder-date').value || todayISO(),
    record_type: document.getElementById('builder-type').value,
    notes: document.getElementById('builder-notes').value.trim(),
    items: state.builder.rows.map((r) => ({
      publisher: r.publisher,
      title: r.title,
      language: r.language,
      copies: r.copies,
      item_date: r.item_date,
      unit_price: r.unit_price,
      discount_percent: r.discount_percent,
      discounted_price: r.discounted_price,
      line_total: r.line_total,
    })),
  };
}

function printInvoice(invoiceData) {
  if (!invoiceData.items || !invoiceData.items.length) {
    showToast('Add at least one book line item to print an invoice.', 'error');
    return;
  }

  let totalCopies = 0;
  let grandTotal = 0;

  const rowsHtml = invoiceData.items
    .map((item, i) => {
      totalCopies += Number(item.copies) || 0;
      grandTotal += Number(item.line_total) || 0;
      const pubFmt = getTextFormatting(item.publisher, item.language);
      const titleFmt = getTextFormatting(item.title, item.language);

      return `
        <tr>
          <td class="center">${i + 1}</td>
          <td dir="${pubFmt.dir}" class="${pubFmt.cls}">${escapeHtml(item.publisher || '—')}</td>
          <td dir="${titleFmt.dir}" class="${titleFmt.cls}">${escapeHtml(item.title)}</td>
          <td class="num">${item.copies}</td>
          <td class="center">${escapeHtml(item.item_date || invoiceData.record_date)}</td>
          <td class="num">${formatRs(item.unit_price)}</td>
          <td class="num">${item.discount_percent}%</td>
          <td class="num">${formatRs(item.discounted_price)}</td>
          <td class="num"><strong>${formatRs(item.line_total)}</strong></td>
        </tr>
      `;
    })
    .join('');

  const printEl = document.getElementById('print-invoice');
  printEl.innerHTML = `
    <div class="inv-header">
      <div>
        <div class="inv-seller-en">${escapeHtml(invoiceData.seller_name)}</div>
        ${
          invoiceData.seller_urdu_name
            ? `<div class="inv-seller-ur" dir="rtl">${escapeHtml(invoiceData.seller_urdu_name)}</div>`
            : ''
        }
        <div style="font-size: 9.5pt; color: #333; margin-top: 2px;">
          ${[invoiceData.seller_city, invoiceData.seller_phone].filter(Boolean).map(escapeHtml).join(' | ')}
        </div>
      </div>
      <div class="inv-meta">
        <div class="inv-type-badge">${escapeHtml(invoiceData.record_type)}</div>
        <div><strong>Period:</strong> ${escapeHtml(invoiceData.month_label)}</div>
        <div><strong>Date:</strong> ${escapeHtml(invoiceData.record_date)}</div>
        ${invoiceData.id ? `<div><strong>Ledger Ref:</strong> #${invoiceData.id}</div>` : ''}
      </div>
    </div>

    <table class="inv-table">
      <thead>
        <tr>
          <th class="center" style="width: 30px;">#</th>
          <th>Publisher</th>
          <th>Title</th>
          <th class="num" style="width: 48px;">Copies</th>
          <th class="center" style="width: 78px;">Date</th>
          <th class="num" style="width: 68px;">Price</th>
          <th class="num" style="width: 52px;">Disc %</th>
          <th class="num" style="width: 74px;">Net Price</th>
          <th class="num" style="width: 86px;">Total Price</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
      <tfoot>
        <tr class="inv-total-row">
          <td colspan="3" style="text-align: right;">GRAND TOTAL</td>
          <td class="num">${totalCopies}</td>
          <td colspan="4"></td>
          <td class="num">${formatRs(grandTotal)}</td>
        </tr>
      </tfoot>
    </table>

    ${
      invoiceData.notes
        ? `<div class="inv-notes"><strong>Notes:</strong> ${escapeHtml(invoiceData.notes)}</div>`
        : ''
    }

    <div class="inv-signatures">
      <div class="inv-sig-box">Prepared By / Store Signature</div>
      <div class="inv-sig-box">Received / Verified By (${escapeHtml(invoiceData.seller_name)})</div>
    </div>
  `;

  window.print();
}

function csvCell(val) {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function exportRecordCsv(invoiceData) {
  if (!invoiceData.items || !invoiceData.items.length) {
    showToast('No items available to export.', 'error');
    return;
  }

  const lines = [
    ['Seller', invoiceData.seller_name, 'Period', invoiceData.month_label, 'Date', invoiceData.record_date, 'Type', invoiceData.record_type],
    [],
    ['#', 'Publisher', 'Title', 'Copies', 'Date', 'Price (Rs)', 'Discount %', 'Discount Price (Rs)', 'Total Price (Rs)'],
  ];

  let totalCopies = 0;
  let grandTotal = 0;

  invoiceData.items.forEach((item, idx) => {
    totalCopies += Number(item.copies) || 0;
    grandTotal += Number(item.line_total) || 0;
    lines.push([
      idx + 1,
      item.publisher || '',
      item.title || '',
      item.copies,
      item.item_date || invoiceData.record_date,
      item.unit_price,
      item.discount_percent,
      item.discounted_price,
      item.line_total,
    ]);
  });

  lines.push(['', '', 'TOTAL', totalCopies, '', '', '', '', grandTotal]);

  // UTF-8 BOM ensures Excel renders Urdu & Arabic cleanly
  const csvContent = '\uFEFF' + lines.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeSeller = (invoiceData.seller_name || 'ledger').replace(/[^a-z0-9]+/gi, '_');
  const safePeriod = (invoiceData.month_label || todayISO()).replace(/[^a-z0-9]+/gi, '_');
  a.href = url;
  a.download = `${safeSeller}_${safePeriod}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// -------------------- View 2: Master Book Catalog --------------------

function renderCatalogTable() {
  const tbody = document.getElementById('catalog-tbody');
  const search = document.getElementById('catalog-search').value.trim().toLowerCase();
  const langFilter = document.getElementById('catalog-lang-filter').value;

  const filtered = state.books.filter((b) => {
    if (langFilter && b.language !== langFilter) return false;
    if (
      search &&
      !b.title.toLowerCase().includes(search) &&
      !(b.publisher || '').toLowerCase().includes(search)
    ) {
      return false;
    }
    return true;
  });

  document.getElementById('catalog-count-label').textContent =
    `Showing ${filtered.length} of ${state.books.length} active titles`;

  if (!filtered.length) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="6">No books match your search criteria.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((book, idx) => {
      if (state.catalog.editingBookId === book.id) {
        const titleFmt = getTextFormatting(book.title, book.language);
        const pubFmt = getTextFormatting(book.publisher, book.language);
        return `
          <tr data-edit-book-row="${book.id}">
            <td class="col-num">${idx + 1}</td>
            <td>
              <input type="text" class="control control-inline ${titleFmt.cls}" dir="${titleFmt.dir}" data-edit-field="title" value="${escapeHtml(book.title)}" />
            </td>
            <td>
              <input type="text" class="control control-inline ${pubFmt.cls}" dir="${pubFmt.dir}" data-edit-field="publisher" value="${escapeHtml(book.publisher || '')}" />
            </td>
            <td>
              <select class="control control-inline" data-edit-field="language">
                <option value="ur" ${book.language === 'ur' ? 'selected' : ''}>Urdu</option>
                <option value="ar" ${book.language === 'ar' ? 'selected' : ''}>Arabic</option>
                <option value="en" ${book.language === 'en' ? 'selected' : ''}>English</option>
              </select>
            </td>
            <td class="text-right">
              <input type="number" class="control control-inline control-num" style="width: 110px;" min="0" step="1" data-edit-field="retail_price" value="${book.retail_price}" />
            </td>
            <td class="text-right">
              <div class="row-actions">
                <button type="button" class="btn btn-primary btn-sm" data-save-book="${book.id}">Save</button>
                <button type="button" class="btn btn-ghost btn-sm" data-cancel-book="${book.id}">Cancel</button>
              </div>
            </td>
          </tr>
        `;
      }

      const titleFmt = getTextFormatting(book.title, book.language);
      const pubFmt = getTextFormatting(book.publisher, book.language);

      return `
        <tr>
          <td class="col-num">${idx + 1}</td>
          <td dir="${titleFmt.dir}" class="${titleFmt.cls}"><strong>${escapeHtml(book.title)}</strong></td>
          <td dir="${pubFmt.dir}" class="${pubFmt.cls}">${escapeHtml(book.publisher || '—')}</td>
          <td><span class="badge badge-${book.language}">${book.language.toUpperCase()}</span></td>
          <td class="num-cell">${formatRs(book.retail_price)}</td>
          <td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-edit-book="${book.id}">Edit</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-delete-book="${book.id}">Delete</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

// RFC-4180 Compliant CSV Parser supporting Urdu/Arabic & quoted commas
function parseCsvText(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

async function handleBulkCsvFile(file) {
  const statusEl = document.getElementById('bulk-import-status');
  try {
    const text = await file.text();
    const parsed = parseCsvText(text);
    if (!parsed.length) {
      showToast('CSV file is empty.', 'error');
      return;
    }

    // Detect header row
    const firstLower = parsed[0].map((c) => c.toLowerCase());
    const hasHeader =
      firstLower.some((c) => c.includes('title')) ||
      firstLower.some((c) => c.includes('publisher')) ||
      firstLower.some((c) => c.includes('price'));

    let idxPublisher = 0;
    let idxTitle = 1;
    let idxPrice = 2;
    let idxLang = 3;
    let startRow = 0;

    if (hasHeader) {
      startRow = 1;
      const findCol = (keywords, fallback) => {
        const found = firstLower.findIndex((h) => keywords.some((k) => h.includes(k)));
        return found >= 0 ? found : fallback;
      };
      idxPublisher = findCol(['publisher', 'pub', 'press'], 0);
      idxTitle = findCol(['title', 'book', 'name'], 1);
      idxPrice = findCol(['price', 'retail', 'rs', 'rate'], 2);
      idxLang = findCol(['lang', 'language'], 3);
    }

    const booksPayload = [];
    for (let i = startRow; i < parsed.length; i++) {
      const r = parsed[i];
      const title = (r[idxTitle] || '').trim();
      if (!title) continue;
      booksPayload.push({
        publisher: (r[idxPublisher] || '').trim(),
        title,
        retail_price: (r[idxPrice] || '0').trim(),
        language: (r[idxLang] || '').trim(),
      });
    }

    if (!booksPayload.length) {
      showToast('No valid book rows found in CSV.', 'error');
      return;
    }

    statusEl.textContent = `Importing ${booksPayload.length} books...`;
    statusEl.classList.remove('hidden');

    const res = await apiFetch('/api/books/bulk', {
      method: 'POST',
      body: JSON.stringify({ books: booksPayload }),
    });

    statusEl.textContent = `CSV Import Complete: ${res.inserted} new book(s) added, ${res.updated} existing price(s) updated${res.skipped ? `, ${res.skipped} skipped` : ''}.`;
    await loadBooks();
    showToast(`Imported ${res.total} books successfully.`, 'success');
  } catch (err) {
    statusEl.classList.add('hidden');
    showToast(err.message, 'error');
  }
}

function downloadSampleCsv() {
  const sample =
    '\uFEFFPublisher,Title,Price,Language\r\n' +
    '"سنگِ میل پبلیکیشنز","پیرِ کامل",1850,ur\r\n' +
    '"دارالسلام","تفسیر السعدی",3400,ar\r\n' +
    '"Oxford University Press","The Murder of History",1750,en\r\n';
  const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'sample_book_catalog.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// -------------------- View 3: Seller Ledgers & History --------------------

function renderSellerSummaries() {
  const grid = document.getElementById('seller-summary-grid');
  const activeSellerFilter = document.getElementById('ledger-seller-filter').value;

  if (!state.ledgers.sellerSummaries.length) {
    grid.innerHTML = '';
    return;
  }

  grid.innerHTML = state.ledgers.sellerSummaries
    .map((s) => {
      const urFmt = getTextFormatting(s.seller_urdu_name, 'ur');
      const isSelected = String(s.seller_id) === String(activeSellerFilter);
      return `
        <div class="summary-card ${isSelected ? 'selected' : ''}" data-summary-seller="${s.seller_id}">
          <div class="summary-card-head">
            <div>
              <div class="summary-seller-en">${escapeHtml(s.seller_name)}</div>
              ${
                s.seller_urdu_name
                  ? `<div class="summary-seller-ur ${urFmt.cls}" dir="${urFmt.dir}">${escapeHtml(s.seller_urdu_name)}</div>`
                  : ''
              }
            </div>
            ${s.seller_city ? `<span class="badge">${escapeHtml(s.seller_city)}</span>` : ''}
          </div>
          <div class="summary-metrics">
            <div>
              <div class="metric-label">Books</div>
              <div class="metric-val">${Number(s.total_copies || 0).toLocaleString('en-PK')}</div>
            </div>
            <div>
              <div class="metric-label">Batches</div>
              <div class="metric-val">${Number(s.batch_count || 0)}</div>
            </div>
            <div>
              <div class="metric-label">Total Value</div>
              <div class="metric-val">${formatRs(s.total_value)}</div>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderLedgersTable() {
  const tbody = document.getElementById('ledgers-tbody');

  if (!state.ledgers.records.length) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="8">No saved monthly records match your filters.</td></tr>';
    return;
  }

  tbody.innerHTML = state.ledgers.records
    .map((rec) => {
      const isSale = rec.record_type.toLowerCase() === 'sale';
      const urFmt = getTextFormatting(rec.seller_urdu_name, 'ur');
      return `
        <tr class="clickable-row" data-open-record="${rec.id}">
          <td class="num">#${rec.id}</td>
          <td class="num">${escapeHtml(rec.record_date)}</td>
          <td>
            <div><strong>${escapeHtml(rec.seller_name)}</strong></div>
            ${
              rec.seller_urdu_name
                ? `<div class="muted ${urFmt.cls}" dir="${urFmt.dir}" style="font-size: 12.5px;">${escapeHtml(rec.seller_urdu_name)}</div>`
                : ''
            }
          </td>
          <td>${escapeHtml(rec.month_label)}</td>
          <td>
            <span class="badge ${isSale ? 'badge-sale' : 'badge-exchange'}">
              ${escapeHtml(rec.record_type)}
            </span>
          </td>
          <td class="num-cell">${Number(rec.total_copies || 0).toLocaleString('en-PK')}</td>
          <td class="num-cell"><strong>${formatRs(rec.grand_total)}</strong></td>
          <td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-view-record="${rec.id}">View</button>
              <button type="button" class="btn btn-secondary btn-sm" data-edit-record="${rec.id}">Edit</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-delete-record="${rec.id}">Delete</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

async function openRecordDetailModal(recordId) {
  try {
    const data = await apiFetch(`/api/records?id=${recordId}`);
    state.ledgers.activeDetail = data;
    const { record, items } = data;

    document.getElementById('record-modal-title').textContent =
      `Record #${record.id} — ${record.seller_name}`;
    document.getElementById('record-modal-subtitle').textContent =
      `${record.month_label} • ${record.record_date} • ${record.record_type}`;

    let totalCopies = 0;
    const rowsHtml = items
      .map((item, idx) => {
        totalCopies += Number(item.copies) || 0;
        const pubFmt = getTextFormatting(item.publisher, item.language);
        const titleFmt = getTextFormatting(item.title, item.language);
        return `
          <tr>
            <td class="col-num">${idx + 1}</td>
            <td dir="${pubFmt.dir}" class="${pubFmt.cls}">${escapeHtml(item.publisher || '—')}</td>
            <td dir="${titleFmt.dir}" class="${titleFmt.cls}"><strong>${escapeHtml(item.title)}</strong></td>
            <td class="num-cell">${item.copies}</td>
            <td class="num">${escapeHtml(item.item_date || record.record_date)}</td>
            <td class="num-cell">${formatRs(item.unit_price)}</td>
            <td class="num-cell">${item.discount_percent}%</td>
            <td class="num-cell">${formatRs(item.discounted_price)}</td>
            <td class="num-cell"><strong>${formatRs(item.line_total)}</strong></td>
          </tr>
        `;
      })
      .join('');

    const urHeader = record.seller_urdu_name
      ? `<div class="font-urdu" dir="rtl" style="font-size: 16px;">${escapeHtml(record.seller_urdu_name)}</div>`
      : '';

    document.getElementById('record-modal-body').innerHTML = `
      <div style="display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px;">
        <div>
          ${urHeader}
          <div class="muted">${[record.seller_city, record.seller_phone].filter(Boolean).map(escapeHtml).join(' • ')}</div>
        </div>
        <div class="text-right">
          <div class="muted">Grand Total</div>
          <div style="font-size: 20px; font-weight: 700; color: var(--primary);">${formatRs(record.grand_total)}</div>
        </div>
      </div>

      <div class="table-responsive" style="border: 1px solid var(--border); border-radius: 6px;">
        <table class="ledger-table">
          <thead>
            <tr>
              <th class="col-num">#</th>
              <th>Publisher</th>
              <th>Title</th>
              <th class="col-copies">Copies</th>
              <th>Date</th>
              <th class="col-price">Price</th>
              <th class="col-disc">Disc %</th>
              <th class="col-disc-price">Disc. Price</th>
              <th class="col-total">Total Price</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr class="total-row">
              <td colspan="3" class="text-right"><strong>Total</strong></td>
              <td class="num-cell"><strong>${totalCopies}</strong></td>
              <td colspan="4"></td>
              <td class="num-cell grand-total-cell"><strong>${formatRs(record.grand_total)}</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>

      ${record.notes ? `<div class="muted"><strong>Notes:</strong> ${escapeHtml(record.notes)}</div>` : ''}
    `;

    document.getElementById('record-modal').classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deleteRecordById(recordId) {
  if (!confirm(`Delete Monthly Record #${recordId}? This cannot be undone.`)) return;
  try {
    await apiFetch(`/api/records?id=${recordId}`, { method: 'DELETE' });
    if (state.builder.editingId === Number(recordId)) {
      resetBuilderToNew();
    }
    document.getElementById('record-modal').classList.add('hidden');
    showToast(`Record #${recordId} deleted.`, 'success');
    await loadLedgers();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// -------------------- Event Listeners --------------------

function bindEvents() {
  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  window.addEventListener('hashchange', () => switchView(resolveInitialView(), false));

  // Modal Close Controls
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.closeModal).classList.add('hidden');
    });
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.add('hidden');
    });
  });

  // Builder Seller & Controls
  document.getElementById('builder-seller').addEventListener('change', updateSellerMetaHint);
  document.getElementById('btn-open-seller-modal').addEventListener('click', () => openSellerModal());
  document.getElementById('btn-new-record').addEventListener('click', resetBuilderToNew);

  document.getElementById('btn-apply-seller-discount').addEventListener('click', () => {
    const seller = getSelectedBuilderSeller();
    if (!seller) {
      showToast('Select a seller first.', 'error');
      return;
    }
    if (!state.builder.rows.length) {
      showToast('No line items to update.', 'error');
      return;
    }
    state.builder.rows.forEach((row) => {
      row.discount_percent = Number(seller.default_discount);
      recalculateRow(row);
    });
    renderBuilderTable();
    showToast(`Applied ${seller.default_discount}% discount to all rows.`, 'success');
  });

  document.getElementById('btn-clear-rows').addEventListener('click', () => {
    if (!state.builder.rows.length) return;
    if (confirm('Clear all line items from the current table?')) {
      state.builder.rows = [];
      renderBuilderTable();
    }
  });

  document.getElementById('btn-save-record').addEventListener('click', saveBuilderRecord);
  document.getElementById('btn-print-invoice').addEventListener('click', () => {
    printInvoice(buildInvoiceDataFromBuilder());
  });
  document.getElementById('btn-export-csv').addEventListener('click', () => {
    exportRecordCsv(buildInvoiceDataFromBuilder());
  });

  // Autocomplete Input
  const searchInput = document.getElementById('book-search-input');
  searchInput.addEventListener('input', () => {
    applyAutoDir(searchInput);
    renderAutocomplete(searchInput.value);
  });

  searchInput.addEventListener('keydown', (e) => {
    const dropdownOpen = !document.getElementById('book-autocomplete-list').classList.contains('hidden');
    if (!dropdownOpen) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      highlightAutocomplete(state.autocomplete.activeIndex + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlightAutocomplete(state.autocomplete.activeIndex - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = state.autocomplete.matches[state.autocomplete.activeIndex];
      if (chosen) addBookToBuilder(chosen);
    } else if (e.key === 'Escape') {
      closeAutocomplete();
    }
  });

  document.getElementById('book-autocomplete-list').addEventListener('click', (e) => {
    const item = e.target.closest('.ac-item');
    if (!item) return;
    const idx = Number(item.dataset.acIndex);
    const chosen = state.autocomplete.matches[idx];
    if (chosen) addBookToBuilder(chosen);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.autocomplete-wrap')) {
      closeAutocomplete();
    }
  });

  // Dynamic Line-Item Auto-Calculation (preserves input focus)
  const builderTbody = document.getElementById('builder-tbody');
  builderTbody.addEventListener('input', (e) => {
    const tr = e.target.closest('tr[data-uid]');
    if (!tr) return;
    const field = e.target.dataset.field;
    if (!field) return;

    const row = state.builder.rows.find((r) => r.uid === tr.dataset.uid);
    if (!row) return;

    if (field === 'item_date') {
      row.item_date = e.target.value;
      return;
    }

    row[field] = Number(e.target.value);
    row.discounted_price = calcDiscountPrice(row.unit_price, row.discount_percent);
    const safeCopies = Math.max(0, Math.round(Number(row.copies) || 0));
    row.line_total = row.discounted_price * safeCopies;

    tr.querySelector('[data-cell="discounted_price"]').textContent = formatRs(row.discounted_price);
    tr.querySelector('[data-cell="line_total"]').innerHTML = `<strong>${formatRs(row.line_total)}</strong>`;
    updateBuilderTotals();
  });

  builderTbody.addEventListener('change', (e) => {
    const tr = e.target.closest('tr[data-uid]');
    if (!tr || !e.target.dataset.field || e.target.dataset.field === 'item_date') return;
    const row = state.builder.rows.find((r) => r.uid === tr.dataset.uid);
    if (!row) return;
    recalculateRow(row);
    e.target.value = row[e.target.dataset.field];
    tr.querySelector('[data-cell="discounted_price"]').textContent = formatRs(row.discounted_price);
    tr.querySelector('[data-cell="line_total"]').innerHTML = `<strong>${formatRs(row.line_total)}</strong>`;
    updateBuilderTotals();
  });

  builderTbody.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-uid]');
    if (!btn) return;
    state.builder.rows = state.builder.rows.filter((r) => r.uid !== btn.dataset.removeUid);
    renderBuilderTable();
  });

  // Seller Form Submit
  document.getElementById('seller-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('seller-form-id').value;
    const payload = {
      id: id ? Number(id) : undefined,
      name: document.getElementById('seller-name').value.trim(),
      urdu_name: document.getElementById('seller-urdu-name').value.trim(),
      city: document.getElementById('seller-city').value.trim(),
      default_discount: Number(document.getElementById('seller-discount').value),
      phone: document.getElementById('seller-phone').value.trim(),
    };

    try {
      const res = await apiFetch('/api/sellers', {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      });
      await loadSellers();
      if (!id && res.seller) {
        document.getElementById('builder-seller').value = String(res.seller.id);
        updateSellerMetaHint();
      }
      renderManageSellersModal();
      document.getElementById('seller-modal').classList.add('hidden');
      showToast(id ? 'Seller updated.' : 'New seller added.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Manage Sellers Modal
  document.getElementById('btn-manage-sellers').addEventListener('click', () => {
    renderManageSellersModal();
    document.getElementById('manage-sellers-modal').classList.remove('hidden');
  });

  document.getElementById('btn-add-seller-from-manager').addEventListener('click', () => {
    openSellerModal();
  });

  document.getElementById('manage-sellers-tbody').addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-seller]');
    if (editBtn) {
      const seller = state.sellers.find((s) => s.id === Number(editBtn.dataset.editSeller));
      if (seller) openSellerModal(seller);
      return;
    }

    const delBtn = e.target.closest('[data-delete-seller]');
    if (delBtn) {
      const id = Number(delBtn.dataset.deleteSeller);
      if (!confirm('Delete this seller?')) return;
      try {
        await apiFetch(`/api/sellers?id=${id}`, { method: 'DELETE' });
        await loadSellers();
        renderManageSellersModal();
        showToast('Seller deleted.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  // Catalog View Events
  const addBookForm = document.getElementById('add-book-form');
  document.getElementById('btn-toggle-add-book').addEventListener('click', () => {
    addBookForm.classList.toggle('hidden');
    if (!addBookForm.classList.contains('hidden')) {
      document.getElementById('new-book-title').focus();
    }
  });
  document.getElementById('btn-cancel-add-book').addEventListener('click', () => {
    addBookForm.classList.add('hidden');
    addBookForm.reset();
  });

  ['new-book-title', 'new-book-publisher'].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => {
      applyAutoDir(el);
      if (id === 'new-book-title') {
        const langSel = document.getElementById('new-book-language');
        if (URDU_REGEX.test(el.value)) langSel.value = 'ur';
        else if (RTL_REGEX.test(el.value)) langSel.value = 'ar';
        else if (el.value.trim()) langSel.value = 'en';
      }
    });
  });

  addBookForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/books', {
        method: 'POST',
        body: JSON.stringify({
          title: document.getElementById('new-book-title').value.trim(),
          publisher: document.getElementById('new-book-publisher').value.trim(),
          language: document.getElementById('new-book-language').value,
          retail_price: Number(document.getElementById('new-book-price').value),
        }),
      });
      addBookForm.reset();
      addBookForm.classList.add('hidden');
      await loadBooks();
      showToast('Book added to catalog.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('catalog-search').addEventListener('input', (e) => {
    applyAutoDir(e.target);
    renderCatalogTable();
  });
  document.getElementById('catalog-lang-filter').addEventListener('change', renderCatalogTable);

  document.getElementById('btn-download-sample-csv').addEventListener('click', downloadSampleCsv);
  document.getElementById('csv-file-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) handleBulkCsvFile(file);
    e.target.value = '';
  });

  // Catalog Inline Editing
  const catalogTbody = document.getElementById('catalog-tbody');
  catalogTbody.addEventListener('input', (e) => {
    if (e.target.dataset.editField === 'title' || e.target.dataset.editField === 'publisher') {
      applyAutoDir(e.target);
    }
  });

  catalogTbody.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-book]');
    if (editBtn) {
      state.catalog.editingBookId = Number(editBtn.dataset.editBook);
      renderCatalogTable();
      return;
    }

    const cancelBtn = e.target.closest('[data-cancel-book]');
    if (cancelBtn) {
      state.catalog.editingBookId = null;
      renderCatalogTable();
      return;
    }

    const saveBtn = e.target.closest('[data-save-book]');
    if (saveBtn) {
      const id = Number(saveBtn.dataset.saveBook);
      const tr = catalogTbody.querySelector(`tr[data-edit-book-row="${id}"]`);
      if (!tr) return;

      const payload = {
        id,
        title: tr.querySelector('[data-edit-field="title"]').value.trim(),
        publisher: tr.querySelector('[data-edit-field="publisher"]').value.trim(),
        language: tr.querySelector('[data-edit-field="language"]').value,
        retail_price: Number(tr.querySelector('[data-edit-field="retail_price"]').value),
      };

      try {
        await apiFetch('/api/books', {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        state.catalog.editingBookId = null;
        await loadBooks();
        showToast('Book updated.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const deleteBtn = e.target.closest('[data-delete-book]');
    if (deleteBtn) {
      const id = Number(deleteBtn.dataset.deleteBook);
      if (!confirm('Remove this book from the active catalog?')) return;
      try {
        const res = await apiFetch(`/api/books?id=${id}`, { method: 'DELETE' });
        await loadBooks();
        showToast(res.message || 'Book removed.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  // Ledgers View Filters & Interactions
  document.getElementById('ledger-seller-filter').addEventListener('change', loadLedgers);
  document.getElementById('ledger-type-filter').addEventListener('change', loadLedgers);

  let monthTimer = null;
  document.getElementById('ledger-month-filter').addEventListener('input', () => {
    clearTimeout(monthTimer);
    monthTimer = setTimeout(loadLedgers, 260);
  });

  document.getElementById('btn-reset-ledger-filters').addEventListener('click', () => {
    document.getElementById('ledger-seller-filter').value = '';
    document.getElementById('ledger-month-filter').value = '';
    document.getElementById('ledger-type-filter').value = '';
    loadLedgers();
  });

  document.getElementById('seller-summary-grid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-summary-seller]');
    if (!card) return;
    const sellerId = card.dataset.summarySeller;
    const select = document.getElementById('ledger-seller-filter');
    select.value = select.value === sellerId ? '' : sellerId;
    loadLedgers();
  });

  document.getElementById('ledgers-tbody').addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-delete-record]');
    if (delBtn) {
      e.stopPropagation();
      await deleteRecordById(delBtn.dataset.deleteRecord);
      return;
    }

    const editBtn = e.target.closest('[data-edit-record]');
    if (editBtn) {
      e.stopPropagation();
      try {
        const data = await apiFetch(`/api/records?id=${editBtn.dataset.editRecord}`);
        loadRecordIntoBuilder(data.record, data.items);
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const viewBtn = e.target.closest('[data-view-record]');
    const row = e.target.closest('tr[data-open-record]');
    const id = viewBtn ? viewBtn.dataset.viewRecord : row ? row.dataset.openRecord : null;
    if (id) {
      await openRecordDetailModal(id);
    }
  });

  // Record Detail Modal Actions
  document.getElementById('btn-modal-print-record').addEventListener('click', () => {
    if (!state.ledgers.activeDetail) return;
    const { record, items } = state.ledgers.activeDetail;
    printInvoice({ ...record, items });
  });

  document.getElementById('btn-modal-csv-record').addEventListener('click', () => {
    if (!state.ledgers.activeDetail) return;
    const { record, items } = state.ledgers.activeDetail;
    exportRecordCsv({ ...record, items });
  });

  document.getElementById('btn-modal-edit-record').addEventListener('click', () => {
    if (!state.ledgers.activeDetail) return;
    const { record, items } = state.ledgers.activeDetail;
    document.getElementById('record-modal').classList.add('hidden');
    loadRecordIntoBuilder(record, items);
  });

  document.getElementById('btn-modal-delete-record').addEventListener('click', async () => {
    if (!state.ledgers.activeDetail) return;
    await deleteRecordById(state.ledgers.activeDetail.record.id);
  });
}

// -------------------- Bootstrap --------------------

async function init() {
  document.getElementById('builder-month').value = currentMonthLabel();
  document.getElementById('builder-date').value = todayISO();

  bindEvents();

  try {
    await Promise.all([loadSellers(), loadBooks()]);
    switchView(resolveInitialView(), false);
  } catch (err) {
    showToast(`Initialization error: ${err.message}`, 'error');
  }
}

document.addEventListener('DOMContentLoaded', init);