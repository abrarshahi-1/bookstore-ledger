/* ==========================================================================
   KitabLedger Frontend Application (Vanilla ES6+, Zero Dependencies)
   ========================================================================== */

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const URDU_REGEX = /[پٹچڈڑژکگںہھےی]/;

const state = {
  user: null,
  needsAdminSetup: false,
  activeView: 'builder',
  sellers: [],
  books: [],
  publishers: [],
  builder: {
    editingId: null,
    rows: [],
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
    activeDetail: null,
  },
  orders: {
    draftItems: [],
    list: [],
    activeDetail: null,
    acMatches: [],
    acIndex: -1,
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

function normalizeStoredRecordType(rawType) {
  return String(rawType || '').trim().toLowerCase() === 'sale' ? 'Sale' : 'Purchase';
}

function formatRecordTypeForRole(rawType, role = state.user?.role) {
  const canonical = normalizeStoredRecordType(rawType);
  if (role === 'seller') {
    return canonical === 'Sale' ? 'Purchase' : 'Sale';
  }
  return canonical;
}

function formatDiscount(val) {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (!Number.isFinite(num)) return '—';
  return `${num}%`;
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
  if (!isRtl) return { dir: 'ltr', cls: '' };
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
  setTimeout(() => el.remove(), 3600);
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    handleSessionExpired();
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function getPublisherDiscountByName(publisherName) {
  const key = String(publisherName || '').trim().toLowerCase();
  if (!key) return null;
  const found = state.publishers.find((p) => p.name.trim().toLowerCase() === key);
  if (!found || found.default_discount === null || found.default_discount === undefined) return null;
  return Number(found.default_discount);
}

// -------------------- Authentication & Role UI --------------------
function showAuthScreen(needsSetup = false) {
  state.user = null;
  state.needsAdminSetup = Boolean(needsSetup);

  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');

  const loginForm = document.getElementById('login-form');
  const setupForm = document.getElementById('setup-form');
  document.getElementById('login-error').classList.add('hidden');
  document.getElementById('setup-error').classList.add('hidden');

  if (state.needsAdminSetup) {
    loginForm.classList.add('hidden');
    setupForm.classList.remove('hidden');
    document.getElementById('setup-password').value = '';
    document.getElementById('setup-password-confirm').value = '';
    document.getElementById('setup-password').focus();
  } else {
    setupForm.classList.add('hidden');
    loginForm.classList.remove('hidden');
    document.getElementById('login-password').value = '';
    document.getElementById('login-username').focus();
  }
}

function resetClientDataState() {
  state.sellers = [];
  state.books = [];
  state.publishers = [];
  state.builder.editingId = null;
  state.builder.rows = [];
  state.catalog.editingBookId = null;
  state.ledgers.records = [];
  state.ledgers.sellerSummaries = [];
  state.ledgers.activeDetail = null;
  state.orders.draftItems = [];
  state.orders.list = [];
  state.orders.activeDetail = null;
  state.orders.acMatches = [];
  state.orders.acIndex = -1;
  document.getElementById('editing-banner').classList.add('hidden');
  document.getElementById('ledger-seller-filter').value = '';
  document.getElementById('ledger-month-filter').value = '';
  document.getElementById('ledger-type-filter').value = '';
  document.getElementById('catalog-search').value = '';
  document.getElementById('catalog-publisher-filter').value = '';
  document.getElementById('catalog-lang-filter').value = '';
  document.getElementById('btn-print-catalog').classList.add('hidden');
  document.getElementById('catalog-order-banner').classList.add('hidden');
  document.getElementById('order-invoice-no').value = '';
  document.getElementById('order-notes').value = '';
  document.getElementById('order-book-search').value = '';
  document.getElementById('orders-seller-filter').value = '';
  document.getElementById('orders-status-filter').value = '';
  document.getElementById('orders-tbody').innerHTML = '';
  document.getElementById('book-search-input').value = '';
  document.getElementById('seller-summary-grid').innerHTML = '';
  document.getElementById('ledgers-tbody').innerHTML = '';
  document.getElementById('catalog-tbody').innerHTML = '';
  document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => m.classList.add('hidden'));
}

function handleSessionExpired() {
  if (!state.user) return;
  resetClientDataState();
  showAuthScreen(false);
  showToast('Your session has expired. Please sign in again.', 'error');
}

function applyRoleUI() {
  const user = state.user;
  if (!user) return;
  const isAdmin = user.role === 'admin';

  const roleBadge = document.getElementById('user-role-badge');
  roleBadge.textContent = isAdmin ? 'Admin' : 'Seller';
  roleBadge.className = `role-badge ${isAdmin ? 'role-badge-admin' : 'role-badge-seller'}`;

  const identityEl = document.getElementById('user-identity-label');
  identityEl.textContent = isAdmin
    ? user.display_name || user.username
    : user.seller_name || user.display_name || user.username;

  // Tabs visibility
  const builderTab = document.querySelector('.tab-btn[data-view="builder"]');
  const catalogTab = document.querySelector('.tab-btn[data-view="catalog"]');
  const ledgersTab = document.querySelector('.tab-btn[data-view="ledgers"]');
  const ordersTab = document.querySelector('.tab-btn[data-view="orders"]');
  builderTab.classList.toggle('hidden', !isAdmin);
  catalogTab.classList.remove('hidden');
  ledgersTab.textContent = isAdmin ? 'Seller Khata' : 'My Ledgers';
  ordersTab.classList.remove('hidden');

  // Catalog view controls (read-only + order for sellers)
  document.getElementById('catalog-admin-actions').classList.toggle('hidden', !isAdmin);
  const actionsCol = document.getElementById('catalog-actions-col');
  actionsCol.classList.remove('hidden');
  actionsCol.textContent = isAdmin ? 'Actions' : 'Order';
  if (!isAdmin) {
    document.getElementById('add-book-form').classList.add('hidden');
    document.getElementById('bulk-import-status').classList.add('hidden');
  }

  // Purchase orders controls
  document.getElementById('order-seller-field').classList.toggle('hidden', !isAdmin);
  document.getElementById('orders-seller-filter').classList.toggle('hidden', !isAdmin);
  document.getElementById('orders-list-subtitle').textContent = isAdmin
    ? 'Review, approve & post seller purchase orders for Ibn al-Arabi Foundation books.'
    : 'Track your submitted Ibn al-Arabi Foundation purchase orders.';

  // Ledgers view controls
  document.getElementById('btn-manage-sellers').classList.toggle('hidden', !isAdmin);
  document.getElementById('ledger-seller-filter').classList.toggle('hidden', !isAdmin);
  document.getElementById('ledgers-heading').textContent = isAdmin
    ? 'Seller Khata'
    : 'My Consignment Ledgers';
  document.getElementById('ledgers-subtitle').textContent = isAdmin
    ? 'Filter consignment batches by seller, period, or transaction type.'
    : `Viewing consignment & exchange records for ${user.seller_name || user.username}.`;

  // Record detail modal edit/delete actions (admin only)
  document.getElementById('btn-modal-delete-record').classList.toggle('hidden', !isAdmin);
  document.getElementById('btn-modal-edit-record').classList.toggle('hidden', !isAdmin);
}

async function enterAuthenticatedApp(user) {
  resetClientDataState();
  state.user = user;
  state.needsAdminSetup = false;

  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');

  applyRoleUI();

  document.getElementById('order-date').value = todayISO();
  document.getElementById('order-invoice-no').value = suggestInvoiceNo();
  renderOrderDraftTable();

  if (user.role === 'admin') {
    document.getElementById('builder-month').value = currentMonthLabel();
    document.getElementById('builder-date').value = todayISO();
    renderBuilderTable();
    try {
      await Promise.all([loadSellers(), loadPublishers(), loadBooks()]);
    } catch (err) {
      showToast(err.message, 'error');
    }
    switchView(resolveInitialView(), false);
  } else {
    try {
      await Promise.all([loadSellers(), loadBooks()]);
    } catch (err) {
      showToast(err.message, 'error');
    }
    const initial = resolveInitialView();
    const sellerTarget = initial === 'catalog' || initial === 'orders' ? initial : 'ledgers';
    switchView(sellerTarget, false);
  }
}

async function handleLogout() {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // Ignore logout network error and clear local state anyway
  }
  resetClientDataState();
  showAuthScreen(false);
  showToast('Signed out.', 'success');
}

// -------------------- Navigation --------------------
function switchView(viewName, updateHash = true) {
  const isSeller = state.user?.role === 'seller';
  const valid = isSeller
    ? ['catalog', 'ledgers', 'orders']
    : ['builder', 'catalog', 'ledgers', 'orders'];
  const fallback = isSeller ? 'ledgers' : 'builder';
  const target = valid.includes(viewName) ? viewName : fallback;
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
  } else if (target === 'orders') {
    renderOrderDraftTable();
    loadOrders();
  }
}

function resolveInitialView() {
  const hash = window.location.hash.replace(/^#\/?/, '').trim();
  const path = window.location.pathname.replace(/^\/+/, '').trim();
  if (hash === 'catalog' || path === 'catalog') return 'catalog';
  if (hash === 'ledgers' || path === 'ledgers') return 'ledgers';
  if (hash === 'orders' || path === 'orders') return 'orders';
  return 'builder';
}

// -------------------- Data Loading --------------------
async function loadSellers() {
  const data = await apiFetch('/api/sellers');
  state.sellers = data.sellers || [];
  renderSellerDropdowns();
}

async function loadPublishers() {
  const data = await apiFetch('/api/publishers');
  state.publishers = data.publishers || [];
  renderPublisherDatalist();
}

function renderCatalogPublisherFilter() {
  const select = document.getElementById('catalog-publisher-filter');
  if (!select) return;
  const prev = select.value;
  const pubMap = new Map();
  for (const b of state.books) {
    const pub = String(b.publisher || '').trim();
    if (!pub) continue;
    const key = pub.toLowerCase();
    if (!pubMap.has(key)) pubMap.set(key, pub);
  }
  const publishers = Array.from(pubMap.values()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  );
  select.innerHTML =
    '<option value="">All Publishers</option>' +
    publishers.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
  if (prev && publishers.some((p) => p.toLowerCase() === prev.toLowerCase())) {
    const match = publishers.find((p) => p.toLowerCase() === prev.toLowerCase());
    select.value = match;
  }
}

async function loadBooks() {
  const data = await apiFetch('/api/books');
  state.books = data.books || [];
  renderCatalogPublisherFilter();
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

// -------------------- Publisher Discounts Modal --------------------
function renderPublisherDatalist() {
  const dl = document.getElementById('publisher-datalist');
  if (!dl) return;
  dl.innerHTML = state.publishers
    .map((p) => `<option value="${escapeHtml(p.name)}"></option>`)
    .join('');
}

async function openPublisherDiscountsModal() {
  const modal = document.getElementById('publisher-discounts-modal');
  const tbody = document.getElementById('publisher-discounts-tbody');
  tbody.innerHTML = '<tr class="empty-row"><td colspan="3">Loading publishers...</td></tr>';
  modal.classList.remove('hidden');

  try {
    await loadPublishers();
    if (!state.publishers.length) {
      tbody.innerHTML =
        '<tr class="empty-row"><td colspan="3">No publishers found yet. Add a publisher to a book first.</td></tr>';
      return;
    }

    tbody.innerHTML = state.publishers
      .map((p) => {
        const fmt = getTextFormatting(p.name);
        const discVal =
          p.default_discount !== null && p.default_discount !== undefined ? p.default_discount : '';
        return `
          <tr data-pub-name="${escapeHtml(p.name)}">
            <td dir="${fmt.dir}" class="${fmt.cls}"><strong>${escapeHtml(p.name)}</strong></td>
            <td class="num-cell">${Number(p.book_count || 0)}</td>
            <td class="text-right">
              <input
                type="number"
                class="control control-inline control-num"
                style="width: 96px;"
                min="0"
                max="100"
                step="0.5"
                placeholder="Default"
                data-pub-discount-input
                value="${discVal}"
              />
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function saveAllPublisherDiscounts() {
  const rows = document.querySelectorAll('#publisher-discounts-tbody tr[data-pub-name]');
  if (!rows.length) return;

  const payload = [];
  rows.forEach((tr) => {
    const name = tr.dataset.pubName;
    const raw = tr.querySelector('[data-pub-discount-input]').value.trim();
    payload.push({
      name,
      default_discount: raw === '' ? null : Number(raw),
    });
  });

  const btn = document.getElementById('btn-save-publisher-discounts');
  btn.disabled = true;
  btn.textContent = 'Saving...';

  try {
    await apiFetch('/api/publishers', {
      method: 'PUT',
      body: JSON.stringify({ publishers: payload }),
    });
    await Promise.all([loadPublishers(), loadBooks()]);
    document.getElementById('publisher-discounts-modal').classList.add('hidden');
    showToast('Publisher discounts updated across catalog.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save All Discounts';
  }
}

// -------------------- Seller Helpers & Modals --------------------
function getSelectedBuilderSeller() {
  const id = Number(document.getElementById('builder-seller').value);
  return state.sellers.find((s) => s.id === id) || null;
}

function renderSellerDropdowns() {
  const builderSelect = document.getElementById('builder-seller');
  const ledgerSelect = document.getElementById('ledger-seller-filter');
  const orderSelect = document.getElementById('order-seller');
  const ordersFilterSelect = document.getElementById('orders-seller-filter');
  const prevBuilderVal = builderSelect.value;
  const prevLedgerVal = ledgerSelect.value;
  const prevOrderVal = orderSelect.value;
  const prevOrdersFilterVal = ordersFilterSelect.value;

  const optionsHtml = state.sellers
    .map((s) => {
      const label = s.urdu_name ? `${s.name} — ${s.urdu_name}` : s.name;
      return `<option value="${s.id}">${escapeHtml(label)}</option>`;
    })
    .join('');

  builderSelect.innerHTML = `<option value="">-- Select Seller --</option>${optionsHtml}`;
  ledgerSelect.innerHTML = `<option value="">All Sellers</option>${optionsHtml}`;
  orderSelect.innerHTML = `<option value="">-- Select Seller --</option>${optionsHtml}`;
  ordersFilterSelect.innerHTML = `<option value="">All Sellers</option>${optionsHtml}`;

  if (prevBuilderVal && state.sellers.some((s) => String(s.id) === String(prevBuilderVal))) {
    builderSelect.value = prevBuilderVal;
  } else if (state.sellers.length && !builderSelect.value) {
    builderSelect.value = String(state.sellers[0].id);
  }

  if (prevOrderVal && state.sellers.some((s) => String(s.id) === String(prevOrderVal))) {
    orderSelect.value = prevOrderVal;
  } else if (state.sellers.length && !orderSelect.value) {
    orderSelect.value = String(state.sellers[0].id);
  }

  if (prevLedgerVal && state.sellers.some((s) => String(s.id) === String(prevLedgerVal))) {
    ledgerSelect.value = prevLedgerVal;
  }

  if (prevOrdersFilterVal && state.sellers.some((s) => String(s.id) === String(prevOrdersFilterVal))) {
    ordersFilterSelect.value = prevOrdersFilterVal;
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

  const hasLogin = Boolean(seller && seller.portal_username);
  document.getElementById('seller-portal-username').value = hasLogin ? seller.portal_username : '';
  document.getElementById('seller-portal-password').value = '';
  document.getElementById('seller-portal-active').checked = hasLogin
    ? seller.portal_active === 1
    : true;
  document.getElementById('seller-portal-pass-hint').textContent = hasLogin
    ? 'Leave password blank to keep the existing password. Clear username to remove portal access.'
    : 'Enter a username and password (min 6 chars) to let this seller sign in.';

  document.getElementById('seller-modal').classList.remove('hidden');
  document.getElementById('seller-name').focus();
}

function renderManageSellersModal() {
  const tbody = document.getElementById('manage-sellers-tbody');
  if (!state.sellers.length) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="7">No sellers found.</td></tr>';
    return;
  }

  tbody.innerHTML = state.sellers
    .map((s) => {
      const urFmt = getTextFormatting(s.urdu_name, 'ur');
      const loginBadge = s.portal_username
        ? s.portal_active === 1
          ? `<span class="badge badge-sale">@${escapeHtml(s.portal_username)}</span>`
          : `<span class="badge badge-disabled">@${escapeHtml(s.portal_username)} (Disabled)</span>`
        : `<span class="muted">Not set</span>`;
      return `
        <tr>
          <td><strong>${escapeHtml(s.name)}</strong></td>
          <td dir="${urFmt.dir}" class="${urFmt.cls}">${escapeHtml(s.urdu_name || '—')}</td>
          <td>${escapeHtml(s.city || '—')}</td>
          <td class="num-cell">${s.default_discount}%</td>
          <td class="num">${escapeHtml(s.phone || '—')}</td>
          <td>${loginBadge}</td>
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
  const hasPubDiscount =
    book.publisher_discount !== null && book.publisher_discount !== undefined;

  const defaultDisc =
    overrides.discount_percent !== undefined
      ? Number(overrides.discount_percent)
      : hasPubDiscount
      ? Number(book.publisher_discount)
      : seller
      ? Number(seller.default_discount)
      : 25;

  const unitPrice =
    overrides.unit_price !== undefined
      ? Math.round(Number(overrides.unit_price))
      : Math.round(Number(book.retail_price) || 0);
  const copies =
    overrides.copies !== undefined ? Math.max(1, Math.round(Number(overrides.copies))) : 1;
  const itemDate =
    overrides.item_date || document.getElementById('builder-date').value || todayISO();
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
            <input type="number" class="control control-inline control-num" style="width: 68px;" min="1" step="1" data-field="copies" value="${row.copies}" />
          </td>
          <td class="col-date">
            <input type="date" class="control control-inline control-date" data-field="item_date" value="${escapeHtml(row.item_date)}" />
          </td>
          <td class="col-price">
            <input type="number" class="control control-inline control-num" min="0" step="1" data-field="unit_price" value="${row.unit_price}" />
          </td>
          <td class="col-disc">
            <input type="number" class="control control-inline control-num" style="width: 72px;" min="0" max="100" step="0.5" data-field="discount_percent" value="${row.discount_percent}" />
          </td>
          <td class="num-cell" data-cell="discounted_price">${formatRs(row.discounted_price)}</td>
          <td class="num-cell" data-cell="line_total"><strong>${formatRs(row.line_total)}</strong></td>
          <td class="col-remove">
            <button type="button" class="icon-btn btn-remove-row" data-remove-uid="${row.uid}" title="Remove row" aria-label="Remove row">&times;</button>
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
  document.getElementById('builder-type').value = 'Purchase';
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
  document.getElementById('builder-type').value = normalizeStoredRecordType(record.record_type);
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
        <button type="button" class="btn btn-secondary btn-sm" id="btn-ac-quick-add">+ Add to Catalog</button>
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
      const discBadge =
        book.publisher_discount !== null && book.publisher_discount !== undefined
          ? `<span class="badge">${book.publisher_discount}% off</span>`
          : '';
      const stockNum = Number(book.stock || 0);
      const stockCls =
        stockNum > 0 ? 'badge-stock-ok' : stockNum < 0 ? 'badge-stock-low' : 'badge-stock-zero';
      const stockBadge = `<span class="badge ${stockCls}">Stock: ${stockNum}</span>`;
      return `
        <div class="ac-item ${index === 0 ? 'active' : ''}" data-ac-index="${index}" role="option">
          <div class="ac-main">
            <div class="ac-title ${titleFmt.cls}" dir="${titleFmt.dir}">${escapeHtml(book.title)}</div>
            <div class="ac-publisher ${pubFmt.cls}" dir="${pubFmt.dir}">${escapeHtml(book.publisher || 'Unknown Publisher')}</div>
          </div>
          <div class="ac-meta">
            ${stockBadge}
            ${discBadge}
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

  if (!sellerId) return showToast('Please select a seller first.', 'error');
  if (!monthLabel) return showToast('Please enter a Month / Period (e.g., November 2026).', 'error');
  if (!recordDate) return showToast('Please select a date.', 'error');
  if (!state.builder.rows.length) return showToast('Add at least one book before saving.', 'error');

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
    loadBooks().catch(() => {});

    showToast(
      res.updated
        ? `Record #${res.record.id} updated successfully.`
        : `Record #${res.record.id} saved successfully.`,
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
        ${invoiceData.seller_urdu_name ? `<div class="inv-seller-ur" dir="rtl">${escapeHtml(invoiceData.seller_urdu_name)}</div>` : ''}
        <div style="font-size: 9.5pt; color: #333; margin-top: 2px;">${[invoiceData.seller_city, invoiceData.seller_phone].filter(Boolean).map(escapeHtml).join(' | ')}</div>
      </div>
      <div class="inv-meta">
        <div class="inv-type-badge">${escapeHtml(formatRecordTypeForRole(invoiceData.record_type))}</div>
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
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr class="inv-total-row">
          <td colspan="3" style="text-align: right;">GRAND TOTAL</td>
          <td class="num">${totalCopies}</td>
          <td colspan="4"></td>
          <td class="num">${formatRs(grandTotal)}</td>
        </tr>
      </tfoot>
    </table>
    ${invoiceData.notes ? `<div class="inv-notes"><strong>Notes:</strong> ${escapeHtml(invoiceData.notes)}</div>` : ''}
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
    ['Seller', invoiceData.seller_name, 'Period', invoiceData.month_label, 'Date', invoiceData.record_date, 'Type', formatRecordTypeForRole(invoiceData.record_type)],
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
function getFilteredCatalogBooks() {
  const search = document.getElementById('catalog-search').value.trim().toLowerCase();
  const publisherFilter = document.getElementById('catalog-publisher-filter').value.trim();
  const langFilter = document.getElementById('catalog-lang-filter').value;
  const hasFilter = Boolean(search || publisherFilter || langFilter);

  const filtered = state.books.filter((b) => {
    if (langFilter && b.language !== langFilter) return false;
    if (
      publisherFilter &&
      String(b.publisher || '').trim().toLowerCase() !== publisherFilter.toLowerCase()
    ) {
      return false;
    }
    if (
      search &&
      !b.title.toLowerCase().includes(search) &&
      !(b.publisher || '').toLowerCase().includes(search)
    ) {
      return false;
    }
    return true;
  });

  return { filtered, search, publisherFilter, langFilter, hasFilter };
}

function printWithDocumentTitle(tempTitle) {
  const prevTitle = document.title;
  const restore = () => {
    document.title = prevTitle;
  };
  document.title = tempTitle;
  window.addEventListener('afterprint', restore, { once: true });
  window.print();
  setTimeout(restore, 1000);
}

function printCatalog() {
  const { filtered, search, publisherFilter, langFilter } = getFilteredCatalogBooks();
  if (!filtered.length) {
    showToast('No books match your current filter to print.', 'error');
    return;
  }

  const rawSearch = document.getElementById('catalog-search').value.trim();
  const uniquePublishers = Array.from(
    new Set(filtered.map((b) => String(b.publisher || '').trim()).filter(Boolean))
  );
  const resolvedPublisher =
    publisherFilter || (uniquePublishers.length === 1 ? uniquePublishers[0] : '');

  const filterParts = [];
  if (publisherFilter) filterParts.push(`Publisher: ${publisherFilter}`);
  if (search) filterParts.push(`Search: "${rawSearch}"`);
  if (langFilter) filterParts.push(`Language: ${langFilter.toUpperCase()}`);

  const rowsHtml = filtered
    .map((book, idx) => {
      const titleFmt = getTextFormatting(book.title, book.language);
      const pubFmt = getTextFormatting(book.publisher, book.language);
      return `
        <tr>
          <td class="center">${idx + 1}</td>
          <td dir="${pubFmt.dir}" class="${pubFmt.cls}">${escapeHtml(book.publisher || '—')}</td>
          <td dir="${titleFmt.dir}" class="${titleFmt.cls}"><strong>${escapeHtml(book.title)}</strong></td>
          <td class="center">${escapeHtml(book.language.toUpperCase())}</td>
          <td class="num"><strong>${formatRs(book.retail_price)}</strong></td>
        </tr>
      `;
    })
    .join('');

  const printEl = document.getElementById('print-invoice');
  printEl.innerHTML = `
    <div class="inv-header">
      <div>
        <div class="inv-seller-en">Kitab Khata <span class="font-urdu" dir="rtl">کتاب کھاتہ</span></div>
        <div style="font-size: 11pt; font-weight: 600; margin-top: 2px;">${escapeHtml(resolvedPublisher ? `${resolvedPublisher} — Book Price List` : 'Book Catalog Price List')}</div>
        ${filterParts.length ? `<div style="font-size: 9.5pt; color: #333; margin-top: 3px;">${filterParts.map(escapeHtml).join(' | ')}</div>` : ''}
      </div>
      <div class="inv-meta">
        <div class="inv-type-badge">Retail Price List</div>
        <div><strong>Total Titles:</strong> ${filtered.length}</div>
        <div><strong>Date:</strong> ${escapeHtml(todayISO())}</div>
      </div>
    </div>

    <table class="inv-table">
      <thead>
        <tr>
          <th class="center" style="width: 34px;">#</th>
          <th style="width: 24%;">Publisher</th>
          <th>Title</th>
          <th class="center" style="width: 64px;">Lang</th>
          <th class="num" style="width: 110px;">Retail Price</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;

  const fileLabel = resolvedPublisher
    ? `Kitab Khata - ${resolvedPublisher}`
    : rawSearch
    ? `Kitab Khata - ${rawSearch}`
    : 'Kitab Khata - Book Catalog';
  printWithDocumentTitle(fileLabel);
}

function renderCatalogTable() {
  const tbody = document.getElementById('catalog-tbody');
  const { filtered, hasFilter } = getFilteredCatalogBooks();

  document.getElementById('catalog-count-label').textContent =
    `Showing ${filtered.length} of ${state.books.length} active titles`;

  const printBtn = document.getElementById('btn-print-catalog');
  if (printBtn) {
    const showPrint = hasFilter && filtered.length > 0;
    printBtn.classList.toggle('hidden', !showPrint);
    if (showPrint) {
      printBtn.textContent = `Print List (${filtered.length})`;
    }
  }

  const isAdmin = state.user?.role === 'admin';

  if (!filtered.length) {
    tbody.innerHTML =
      `<tr class="empty-row"><td colspan="9">No books match your search criteria.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((book, idx) => {
      const titleFmt = getTextFormatting(book.title, book.language);
      const pubFmt = getTextFormatting(book.publisher, book.language);
      const stockNum = Number(book.stock || 0);
      const khataNum = Number(book.khata_copies || 0);

      if (isAdmin && state.catalog.editingBookId === book.id) {
        const discVal =
          book.publisher_discount !== null && book.publisher_discount !== undefined
            ? book.publisher_discount
            : '';
        return `
          <tr data-edit-book-row="${book.id}">
            <td class="col-num">${idx + 1}</td>
            <td>
              <input type="text" class="control control-inline ${titleFmt.cls}" dir="${titleFmt.dir}" data-edit-field="title" value="${escapeHtml(book.title)}" />
            </td>
            <td>
              <input type="text" class="control control-inline ${pubFmt.cls}" dir="${pubFmt.dir}" list="publisher-datalist" data-edit-field="publisher" value="${escapeHtml(book.publisher || '')}" />
            </td>
            <td class="text-right">
              <input
                type="number"
                class="control control-inline control-num"
                style="width: 82px;"
                min="0"
                max="100"
                step="0.5"
                placeholder="Pub %"
                title="Applies to all books by this publisher"
                data-edit-field="publisher_discount"
                value="${discVal}"
              />
            </td>
            <td>
              <select class="control control-inline" data-edit-field="language">
                <option value="ur" ${book.language === 'ur' ? 'selected' : ''}>Urdu</option>
                <option value="ar" ${book.language === 'ar' ? 'selected' : ''}>Arabic</option>
                <option value="en" ${book.language === 'en' ? 'selected' : ''}>English</option>
              </select>
            </td>
            <td class="text-right">
              <input type="number" class="control control-inline control-num" style="width: 80px;" step="1" data-edit-field="stock" value="${stockNum}" />
            </td>
            <td class="num-cell">
              <button type="button" class="khata-count-btn ${khataNum === 0 ? 'is-zero' : ''}" data-book-history="${book.id}" title="View Seller Khata records for this book">${khataNum}</button>
            </td>
            <td class="text-right">
              <input type="number" class="control control-inline control-num" style="width: 105px;" min="0" step="1" data-edit-field="retail_price" value="${book.retail_price}" />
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

      const discDisplay = book.publisher ? formatDiscount(book.publisher_discount) : '—';
      const stockCls =
        stockNum > 0 ? 'badge-stock-ok' : stockNum < 0 ? 'badge-stock-low' : 'badge-stock-zero';
      return `
        <tr>
          <td class="col-num">${idx + 1}</td>
          <td dir="${titleFmt.dir}" class="${titleFmt.cls}"><strong>${escapeHtml(book.title)}</strong></td>
          <td dir="${pubFmt.dir}" class="${pubFmt.cls}">${escapeHtml(book.publisher || '—')}</td>
          <td class="num-cell" title="${book.publisher ? 'Publisher-level discount' : 'Assign a publisher to set a publisher discount'}">
            ${book.publisher && book.publisher_discount !== null && book.publisher_discount !== undefined ? `<span class="badge">${discDisplay}</span>` : `<span class="muted">${discDisplay}</span>`}
          </td>
          <td><span class="badge badge-${book.language}">${book.language.toUpperCase()}</span></td>
          <td class="num-cell"><span class="badge ${stockCls}">${stockNum}</span></td>
          <td class="num-cell">
            <button type="button" class="khata-count-btn ${khataNum === 0 ? 'is-zero' : ''}" data-book-history="${book.id}" title="View Seller Khata records for this book">${khataNum} ${khataNum === 1 ? 'copy' : 'copies'}</button>
          </td>
          <td class="num-cell">${formatRs(book.retail_price)}</td>
          ${
            isAdmin
              ? `<td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-edit-book="${book.id}">Edit</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-delete-book="${book.id}">Delete</button>
            </div>
          </td>`
              : `<td class="text-right">
            ${
              isIbnAlArabiBook(book)
                ? `<button type="button" class="btn btn-primary btn-sm" data-add-to-order="${book.id}">+ Order</button>`
                : `<span class="muted">—</span>`
            }
          </td>`
          }
        </tr>
      `;
    })
    .join('');
}

async function openBookHistoryModal(bookId) {
  const modal = document.getElementById('book-history-modal');
  const titleEl = document.getElementById('book-history-title');
  const subEl = document.getElementById('book-history-subtitle');
  const bodyEl = document.getElementById('book-history-body');

  titleEl.textContent = 'Book Stock & Khata History';
  subEl.textContent = 'Loading...';
  bodyEl.innerHTML = '<p class="muted">Loading records...</p>';
  modal.classList.remove('hidden');

  try {
    const data = await apiFetch(`/api/books?history_id=${bookId}`);
    const { book, entries, total_khata_copies, total_khata_value } = data;
    const titleFmt = getTextFormatting(book.title, book.language);

    titleEl.innerHTML = `<span dir="${titleFmt.dir}" class="${titleFmt.cls}">${escapeHtml(book.title)}</span>`;
    subEl.textContent = `${book.publisher || 'No Publisher'} • Retail: ${formatRs(book.retail_price)}`;

    const rowsHtml = entries.length
      ? entries
          .map((e) => {
            const displayType = formatRecordTypeForRole(e.record_type);
            const isSale = displayType === 'Sale';
            return `
              <tr class="clickable-row" data-history-record="${e.record_id}">
                <td class="num"><strong>#${e.record_id}</strong></td>
                <td class="num">${escapeHtml(e.item_date)}</td>
                <td>${escapeHtml(e.month_label)}</td>
                <td><strong>${escapeHtml(e.seller_name)}</strong></td>
                <td><span class="badge ${isSale ? 'badge-sale' : 'badge-purchase'}">${escapeHtml(displayType)}</span></td>
                <td class="num-cell"><strong>${Number(e.copies || 0)}</strong></td>
                <td class="num-cell">${formatRs(e.discounted_price)}</td>
                <td class="num-cell"><strong>${formatRs(e.line_total)}</strong></td>
              </tr>
            `;
          })
          .join('')
      : `<tr class="empty-row"><td colspan="8">No copies of this book have been added to Seller Khata yet.</td></tr>`;

    bodyEl.innerHTML = `
      <div class="history-metrics">
        <div>
          <div class="metric-label">Available Stock</div>
          <div class="metric-val">${Number(book.stock || 0).toLocaleString('en-PK')} copies</div>
        </div>
        <div>
          <div class="metric-label">${state.user?.role === 'seller' ? 'Your Khata Copies' : 'Added to Seller Khata'}</div>
          <div class="metric-val">${Number(total_khata_copies || 0).toLocaleString('en-PK')} copies</div>
        </div>
        <div>
          <div class="metric-label">Total Khata Value</div>
          <div class="metric-val">${formatRs(total_khata_value)}</div>
        </div>
      </div>
      <div class="table-responsive">
        <table class="ledger-table">
          <thead>
            <tr>
              <th>Ref #</th>
              <th>Date</th>
              <th>Period</th>
              <th>Seller</th>
              <th>Type</th>
              <th class="text-right">Copies</th>
              <th class="text-right">Net Price</th>
              <th class="text-right">Total</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  } catch (err) {
    bodyEl.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

// RFC-4180 Compliant CSV Parser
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

    const firstLower = parsed[0].map((c) => c.toLowerCase());
    const hasHeader =
      firstLower.some((c) => c.includes('title') || c.includes('book')) ||
      firstLower.some((c) => c.includes('publisher')) ||
      firstLower.some((c) => c.includes('price'));

    let idxPublisher = 0;
    let idxTitle = 1;
    let idxPrice = 2;
    let idxLang = 3;
    let idxDiscount = -1;
    let idxStock = -1;
    let startRow = 0;

    if (hasHeader) {
      startRow = 1;
      const findCol = (keywords, fallback) => {
        const i = firstLower.findIndex((h) => keywords.some((k) => h.includes(k)));
        return i >= 0 ? i : fallback;
      };
      idxPublisher = findCol(['publisher', 'pub'], 0);
      idxTitle = findCol(['title', 'book', 'name'], 1);
      idxPrice = findCol(['price', 'retail', 'rs'], 2);
      idxLang = findCol(['lang'], 3);
      idxDiscount = findCol(['discount', 'disc'], -1);
      idxStock = findCol(['stock', 'qty', 'quantity'], -1);
    }

    const booksPayload = [];
    for (let i = startRow; i < parsed.length; i++) {
      const cols = parsed[i];
      const title = (cols[idxTitle] || '').trim();
      if (!title) continue;
      const item = {
        publisher: (cols[idxPublisher] || '').trim(),
        title,
        price: cols[idxPrice] ?? 0,
        language: (cols[idxLang] || '').trim(),
      };
      if (idxDiscount >= 0 && cols[idxDiscount] !== undefined && cols[idxDiscount] !== '') {
        item.publisher_discount = cols[idxDiscount];
      }
      if (idxStock >= 0 && cols[idxStock] !== undefined && cols[idxStock] !== '') {
        item.stock = cols[idxStock];
      }
      booksPayload.push(item);
    }

    if (!booksPayload.length) {
      showToast('No valid book rows detected in CSV.', 'error');
      return;
    }

    const res = await apiFetch('/api/books/bulk', {
      method: 'POST',
      body: JSON.stringify({ books: booksPayload }),
    });

    statusEl.textContent = `CSV Import Complete: ${res.inserted} new book(s) added, ${res.updated} existing price(s) updated.`;
    statusEl.classList.remove('hidden');
    await Promise.all([loadPublishers(), loadBooks()]);
    showToast('Bulk CSV import completed.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function downloadSampleCsv() {
  const sample = [
    ['Publisher', 'Title', 'Price', 'Language', 'Discount'],
    ['Suhail Academy', 'A Complete Guide to Understanding Islam', '1600', 'en', '35'],
    ['Mushtaq Book Corner', 'انسان کامل — Insan-e-Kamil', '600', 'ur', '40'],
    ['Darussalam', 'رياض الصالحين', '1900', 'ar', '30'],
  ];
  const content = '\uFEFF' + sample.map((r) => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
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
const SHORT_MONTHS = {
  january: 'Jan',
  february: 'Feb',
  march: 'Mar',
  april: 'Apr',
  may: 'May',
  june: 'Jun',
  july: 'Jul',
  august: 'Aug',
  september: 'Sep',
  october: 'Oct',
  november: 'Nov',
  december: 'Dec',
};

function formatShortPeriod(label) {
  const str = String(label || '').trim();
  if (!str) return '';
  return str.replace(
    /^(january|february|march|april|may|june|july|august|september|october|november|december)\b/i,
    (m) => SHORT_MONTHS[m.toLowerCase()] || m
  );
}

function formatSummaryPeriods(summary) {
  const raw = Array.isArray(summary.periods) && summary.periods.length
    ? summary.periods
    : summary.period_label
    ? [summary.period_label]
    : [];
  if (!raw.length) return { text: '', title: '' };
  const formatted = raw.map(formatShortPeriod);
  const title = raw.join(', ');
  if (formatted.length === 1) return { text: formatted[0], title };
  if (formatted.length === 2) return { text: `${formatted[0]}, ${formatted[1]}`, title };
  return { text: `${formatted[0]} (+${formatted.length - 1})`, title };
}

function renderSellerSummaries() {
  const grid = document.getElementById('seller-summary-grid');
  const activeSeller = document.getElementById('ledger-seller-filter').value;

  if (!state.ledgers.sellerSummaries.length) {
    grid.innerHTML = '';
    return;
  }

  grid.innerHTML = state.ledgers.sellerSummaries
    .map((s) => {
      const urFmt = getTextFormatting(s.seller_urdu_name, 'ur');
      const isSelected = String(activeSeller) === String(s.seller_id);
      const period = formatSummaryPeriods(s);
      return `
        <div class="summary-card ${isSelected ? 'selected' : ''}" data-summary-seller="${s.seller_id}">
          <div class="summary-card-head">
            <div>
              <div class="summary-seller-en">${escapeHtml(s.seller_name)}</div>
              ${s.seller_urdu_name ? `<div class="summary-seller-ur ${urFmt.cls}" dir="${urFmt.dir}">${escapeHtml(s.seller_urdu_name)}</div>` : ''}
            </div>
            <div class="summary-card-badges">
              ${period.text ? `<span class="badge badge-period" title="${escapeHtml(period.title)}">${escapeHtml(period.text)}</span>` : ''}
              ${s.seller_city ? `<span class="badge">${escapeHtml(s.seller_city)}</span>` : ''}
            </div>
          </div>
          <div class="summary-metrics">
            <div>
              <div class="metric-label">Batches</div>
              <div class="metric-val">${Number(s.batch_count || 0)}</div>
            </div>
            <div>
              <div class="metric-label">Copies</div>
              <div class="metric-val">${Number(s.total_copies || 0).toLocaleString('en-PK')}</div>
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
    tbody.innerHTML =
      '<tr class="empty-row"><td colspan="8">No saved monthly records match your current filters.</td></tr>';
    return;
  }

  tbody.innerHTML = state.ledgers.records
    .map((r) => {
      const displayType = formatRecordTypeForRole(r.record_type);
      const isSale = displayType === 'Sale';
      return `
        <tr class="clickable-row" data-open-record="${r.id}">
          <td class="num"><strong>#${r.id}</strong></td>
          <td class="num">${escapeHtml(r.record_date)}</td>
          <td>
            <strong>${escapeHtml(r.seller_name)}</strong>
            ${r.seller_urdu_name ? `<div class="muted font-urdu" dir="rtl" style="font-size:12.5px; line-height:1.7;">${escapeHtml(r.seller_urdu_name)}</div>` : ''}
          </td>
          <td>${escapeHtml(r.month_label)}</td>
          <td><span class="badge ${isSale ? 'badge-sale' : 'badge-purchase'}">${escapeHtml(displayType)}</span></td>
          <td class="num-cell">${Number(r.total_copies || 0).toLocaleString('en-PK')}</td>
          <td class="num-cell"><strong>${formatRs(r.grand_total)}</strong></td>
          <td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-view-record="${r.id}">View</button>
              <button type="button" class="btn btn-ghost btn-sm" data-print-record="${r.id}">Print</button>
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

    document.getElementById('record-modal-title').textContent = `Ledger #${record.id} — ${record.seller_name}`;
    document.getElementById('record-modal-subtitle').textContent =
      `${record.month_label} • ${record.record_date} • ${formatRecordTypeForRole(record.record_type)}`;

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

    document.getElementById('record-modal-body').innerHTML = `
      ${record.notes ? `<div class="status-banner" style="background: var(--surface-subtle); border-color: var(--border); color: var(--text);"><strong>Notes:</strong> ${escapeHtml(record.notes)}</div>` : ''}
      <div class="table-responsive">
        <table class="ledger-table">
          <thead>
            <tr>
              <th class="col-num">#</th>
              <th>Publisher</th>
              <th>Title</th>
              <th class="text-right">Copies</th>
              <th>Date</th>
              <th class="text-right">Price</th>
              <th class="text-right">Disc %</th>
              <th class="text-right">Net Price</th>
              <th class="text-right">Total</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr class="total-row">
              <td colspan="3" class="text-right"><strong>Total</strong></td>
              <td class="num-cell"><strong>${totalCopies.toLocaleString('en-PK')}</strong></td>
              <td colspan="4"></td>
              <td class="num-cell grand-total-cell"><strong>${formatRs(record.grand_total)}</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>
    `;

    document.getElementById('record-modal').classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function buildInvoiceDataFromDetail(detail) {
  const { record, items } = detail;
  return {
    id: record.id,
    seller_name: record.seller_name,
    seller_urdu_name: record.seller_urdu_name,
    seller_city: record.seller_city,
    seller_phone: record.seller_phone,
    month_label: record.month_label,
    record_date: record.record_date,
    record_type: record.record_type,
    notes: record.notes,
    items,
  };
}

// -------------------- View 4: Purchase Orders (Ibn al-Arabi Foundation) --------------------
const IBN_AL_ARABI_PUBLISHER = 'ibn al-arabi foundation';

function isIbnAlArabiBook(book) {
  return String(book?.publisher || '').trim().toLowerCase() === IBN_AL_ARABI_PUBLISHER;
}

function getIbnAlArabiDiscount() {
  const sampleBook = state.books.find((b) => isIbnAlArabiBook(b));
  if (
    sampleBook &&
    sampleBook.publisher_discount !== null &&
    sampleBook.publisher_discount !== undefined
  ) {
    return Number(sampleBook.publisher_discount);
  }
  const pubDisc = getPublisherDiscountByName('Ibn al-Arabi Foundation');
  if (pubDisc !== null) return pubDisc;
  const sellerId =
    state.user?.role === 'seller'
      ? Number(state.user.seller_id)
      : Number(document.getElementById('order-seller')?.value);
  const seller = state.sellers.find((s) => s.id === sellerId);
  return seller && seller.default_discount !== undefined ? Number(seller.default_discount) : 40;
}

function suggestInvoiceNo() {
  const stamp = todayISO().replace(/-/g, '');
  const seq = String(Math.floor(100 + Math.random() * 900));
  return `PO-${stamp}-${seq}`;
}

function updateOrderDraftIndicators() {
  const totalBooks = state.orders.draftItems.length;
  const totalQty = state.orders.draftItems.reduce((sum, r) => sum + r.quantity, 0);

  const ordersTab = document.querySelector('.tab-btn[data-view="orders"]');
  if (ordersTab) {
    ordersTab.textContent = totalBooks > 0 ? `Purchase Orders (${totalQty})` : 'Purchase Orders';
  }

  const banner = document.getElementById('catalog-order-banner');
  const summaryEl = document.getElementById('catalog-order-summary');
  if (banner && summaryEl) {
    banner.classList.toggle('hidden', totalBooks === 0);
    summaryEl.textContent = `${totalBooks} title(s), ${totalQty} copy/copies`;
  }
}

function addBookToPurchaseOrder(book, quantity = 1) {
  if (!isIbnAlArabiBook(book)) {
    return showToast('Only Ibn al-Arabi Foundation books can be ordered.', 'error');
  }

  const existing = state.orders.draftItems.find((item) => item.book_id === book.id);
  const discount = getIbnAlArabiDiscount();
  const unitPrice = Math.max(0, Math.round(Number(book.retail_price) || 0));

  if (existing) {
    existing.quantity += Math.max(1, Math.round(Number(quantity) || 1));
    existing.discount_percent = discount;
    existing.discounted_price = calcDiscountPrice(existing.unit_price, discount);
    existing.line_total = existing.discounted_price * existing.quantity;
  } else {
    const qty = Math.max(1, Math.round(Number(quantity) || 1));
    const discountedPrice = calcDiscountPrice(unitPrice, discount);
    state.orders.draftItems.push({
      book_id: book.id,
      title: book.title,
      language: book.language || 'ur',
      stock: Number(book.stock || 0),
      quantity: qty,
      unit_price: unitPrice,
      discount_percent: discount,
      discounted_price: discountedPrice,
      line_total: discountedPrice * qty,
    });
  }

  renderOrderDraftTable();
  const input = document.getElementById('order-book-search');
  if (input) {
    input.value = '';
    applyAutoDir(input);
  }
  closeOrderAutocomplete();
  showToast(`Added "${book.title}" to Purchase Order.`, 'success');
}

function closeOrderAutocomplete() {
  state.orders.acMatches = [];
  state.orders.acIndex = -1;
  const listEl = document.getElementById('order-autocomplete-list');
  if (listEl) listEl.classList.add('hidden');
}

function renderOrderAutocomplete(query) {
  const listEl = document.getElementById('order-autocomplete-list');
  const q = query.trim().toLowerCase();
  if (!q) {
    closeOrderAutocomplete();
    return;
  }

  const matches = state.books
    .filter((b) => isIbnAlArabiBook(b) && b.title.toLowerCase().includes(q))
    .slice(0, 25);

  state.orders.acMatches = matches;
  state.orders.acIndex = matches.length ? 0 : -1;

  if (!matches.length) {
    listEl.innerHTML = `<div class="ac-empty"><span>No Ibn al-Arabi Foundation books match "${escapeHtml(query)}".</span></div>`;
    listEl.classList.remove('hidden');
    return;
  }

  listEl.innerHTML = matches
    .map((book, index) => {
      const titleFmt = getTextFormatting(book.title, book.language);
      const stockNum = Number(book.stock || 0);
      const stockCls =
        stockNum > 0 ? 'badge-stock-ok' : stockNum < 0 ? 'badge-stock-low' : 'badge-stock-zero';
      return `
        <div class="ac-item ${index === 0 ? 'active' : ''}" data-order-ac-index="${index}" role="option">
          <div class="ac-main">
            <div class="ac-title ${titleFmt.cls}" dir="${titleFmt.dir}">${escapeHtml(book.title)}</div>
          </div>
          <div class="ac-meta">
            <span class="badge ${stockCls}">Stock: ${stockNum}</span>
            <span class="badge badge-${book.language}">${book.language.toUpperCase()}</span>
            <span class="ac-price">${formatRs(book.retail_price)}</span>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.classList.remove('hidden');
}

function highlightOrderAutocomplete(nextIndex) {
  const matches = state.orders.acMatches;
  if (!matches.length) return;
  const bounded = (nextIndex + matches.length) % matches.length;
  state.orders.acIndex = bounded;
  document.querySelectorAll('#order-autocomplete-list .ac-item').forEach((el, idx) => {
    const active = idx === bounded;
    el.classList.toggle('active', active);
    if (active) el.scrollIntoView({ block: 'nearest' });
  });
}

function updateOrderDraftTotals() {
  let totalQty = 0;
  let grandTotal = 0;
  for (const r of state.orders.draftItems) {
    totalQty += r.quantity;
    grandTotal += r.line_total;
  }
  document.getElementById('order-total-qty').textContent = totalQty.toLocaleString('en-PK');
  document.getElementById('order-grand-total').textContent = formatRs(grandTotal);
  updateOrderDraftIndicators();
}

function renderOrderDraftTable() {
  const tbody = document.getElementById('order-draft-tbody');
  if (!tbody) return;

  if (!state.orders.draftItems.length) {
    tbody.innerHTML = `
      <tr class="empty-row">
        <td colspan="9">No books in this order yet. Search above or click <strong>+ Order</strong> in Master Book Catalog.</td>
      </tr>
    `;
    updateOrderDraftTotals();
    return;
  }

  tbody.innerHTML = state.orders.draftItems
    .map((item, idx) => {
      const titleFmt = getTextFormatting(item.title, item.language);
      const stockCls =
        item.stock > 0 ? 'badge-stock-ok' : item.stock < 0 ? 'badge-stock-low' : 'badge-stock-zero';
      return `
        <tr data-order-book-id="${item.book_id}">
          <td class="col-num">${idx + 1}</td>
          <td dir="${titleFmt.dir}" class="${titleFmt.cls}"><strong>${escapeHtml(item.title)}</strong></td>
          <td class="num-cell"><span class="badge ${stockCls}">${item.stock}</span></td>
          <td class="text-right">
            <input type="number" class="control control-inline control-num" style="width: 76px;" min="1" step="1" data-order-qty="${item.book_id}" value="${item.quantity}" />
          </td>
          <td class="num-cell">${formatRs(item.unit_price)}</td>
          <td class="num-cell">${item.discount_percent}%</td>
          <td class="num-cell">${formatRs(item.discounted_price)}</td>
          <td class="num-cell" data-order-line-total="${item.book_id}"><strong>${formatRs(item.line_total)}</strong></td>
          <td class="col-remove">
            <button type="button" class="icon-btn btn-remove-row" data-remove-order-book="${item.book_id}" title="Remove book" aria-label="Remove book">&times;</button>
          </td>
        </tr>
      `;
    })
    .join('');

  updateOrderDraftTotals();
}

async function submitPurchaseOrder() {
  const invoiceNo = document.getElementById('order-invoice-no').value.trim();
  const orderDate = document.getElementById('order-date').value || todayISO();
  const notes = document.getElementById('order-notes').value.trim();
  const isAdmin = state.user?.role === 'admin';
  const sellerId = isAdmin
    ? Number(document.getElementById('order-seller').value)
    : Number(state.user?.seller_id);

  if (isAdmin && !sellerId) return showToast('Please select a seller.', 'error');
  if (!invoiceNo) return showToast('Please enter an Invoice No.', 'error');
  if (!state.orders.draftItems.length) {
    return showToast('Add at least one Ibn al-Arabi Foundation book before submitting.', 'error');
  }

  const btn = document.getElementById('btn-submit-order');
  btn.disabled = true;
  btn.textContent = 'Submitting...';

  try {
    const res = await apiFetch('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        seller_id: isAdmin ? sellerId : undefined,
        invoice_no: invoiceNo,
        order_date: orderDate,
        notes,
        items: state.orders.draftItems.map((item) => ({
          book_id: item.book_id,
          quantity: item.quantity,
        })),
      }),
    });

    state.orders.draftItems = [];
    document.getElementById('order-invoice-no').value = suggestInvoiceNo();
    document.getElementById('order-notes').value = '';
    renderOrderDraftTable();
    await loadOrders();
    showToast(`Purchase Order Invoice #${res.order.invoice_no} submitted.`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Submit Purchase Order';
  }
}

async function loadOrders() {
  const params = new URLSearchParams();
  if (state.user?.role === 'admin') {
    const sellerId = document.getElementById('orders-seller-filter').value;
    if (sellerId) params.set('seller_id', sellerId);
  }
  const status = document.getElementById('orders-status-filter').value;
  if (status) params.set('status', status);

  const query = params.toString() ? `?${params.toString()}` : '';
  const data = await apiFetch(`/api/orders${query}`);
  state.orders.list = data.orders || [];
  renderOrdersTable();
}

function renderOrdersTable() {
  const tbody = document.getElementById('orders-tbody');
  if (!tbody) return;
  const isAdmin = state.user?.role === 'admin';

  if (!state.orders.list.length) {
    tbody.innerHTML =
      '<tr class="empty-row"><td colspan="8">No purchase orders found.</td></tr>';
    return;
  }

  tbody.innerHTML = state.orders.list
    .map((o) => {
      const statusLower = String(o.status || 'Pending').toLowerCase();
      const statusCls = `badge-status-${statusLower}`;
      const isPending = o.status === 'Pending';
      return `
        <tr class="clickable-row" data-open-order="${o.id}">
          <td class="num"><strong>#${o.id}</strong></td>
          <td><strong>${escapeHtml(o.invoice_no)}</strong></td>
          <td class="num">${escapeHtml(o.order_date)}</td>
          <td>
            <strong>${escapeHtml(o.seller_name)}</strong>
            ${o.seller_urdu_name ? `<div class="muted font-urdu" dir="rtl" style="font-size:12.5px; line-height:1.7;">${escapeHtml(o.seller_urdu_name)}</div>` : ''}
          </td>
          <td class="num-cell">${Number(o.total_quantity || 0).toLocaleString('en-PK')} (${Number(o.item_count || 0)} titles)</td>
          <td class="num-cell"><strong>${formatRs(o.grand_total)}</strong></td>
          <td><span class="badge ${statusCls}">${escapeHtml(o.status)}</span></td>
          <td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-view-order="${o.id}">View</button>
              ${
                isAdmin && isPending
                  ? `<button type="button" class="btn btn-primary btn-sm" data-approve-order="${o.id}">Approve</button>`
                  : ''
              }
              ${
                isPending
                  ? `<button type="button" class="btn btn-danger-outline btn-sm" data-cancel-order="${o.id}">Cancel</button>`
                  : ''
              }
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

async function openOrderDetailModal(orderId) {
  try {
    const data = await apiFetch(`/api/orders?id=${orderId}`);
    state.orders.activeDetail = data;
    const { order, items } = data;
    const isAdmin = state.user?.role === 'admin';
    const isPending = order.status === 'Pending';

    document.getElementById('order-modal-title').textContent =
      `Purchase Order #${order.id} — Invoice ${order.invoice_no}`;
    document.getElementById('order-modal-subtitle').textContent =
      `${order.seller_name} • ${order.order_date} • Status: ${order.status}${order.linked_record_id ? ` (Khata #${order.linked_record_id})` : ''}`;

    let totalQty = 0;
    const rowsHtml = items
      .map((item, idx) => {
        totalQty += Number(item.quantity) || 0;
        const titleFmt = getTextFormatting(item.title, item.language);
        return `
          <tr>
            <td class="col-num">${idx + 1}</td>
            <td dir="${titleFmt.dir}" class="${titleFmt.cls}"><strong>${escapeHtml(item.title)}</strong></td>
            <td class="num-cell">${item.quantity}</td>
            <td class="num-cell">${formatRs(item.unit_price)}</td>
            <td class="num-cell">${item.discount_percent}%</td>
            <td class="num-cell">${formatRs(item.discounted_price)}</td>
            <td class="num-cell"><strong>${formatRs(item.line_total)}</strong></td>
          </tr>
        `;
      })
      .join('');

    document.getElementById('order-modal-body').innerHTML = `
      ${order.notes ? `<div class="status-banner" style="background: var(--surface-subtle); border-color: var(--border); color: var(--text);"><strong>Notes:</strong> ${escapeHtml(order.notes)}</div>` : ''}
      <div class="table-responsive">
        <table class="ledger-table">
          <thead>
            <tr>
              <th class="col-num">#</th>
              <th>Title (Ibn al-Arabi Foundation)</th>
              <th class="text-right">Quantity</th>
              <th class="text-right">Retail Price</th>
              <th class="text-right">Disc %</th>
              <th class="text-right">Net Price</th>
              <th class="text-right">Total</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr class="total-row">
              <td colspan="2" class="text-right"><strong>Total</strong></td>
              <td class="num-cell"><strong>${totalQty.toLocaleString('en-PK')}</strong></td>
              <td colspan="3"></td>
              <td class="num-cell grand-total-cell"><strong>${formatRs(order.grand_total)}</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>
    `;

    document.getElementById('btn-modal-cancel-order').classList.toggle('hidden', !isPending);
    document
      .getElementById('btn-modal-approve-order')
      .classList.toggle('hidden', !(isAdmin && isPending));

    document.getElementById('order-modal').classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleOrderAction(orderId, action) {
  const msg =
    action === 'approve'
      ? `Approve Purchase Order #${orderId} and post it to Seller Khata (deducting stock)?`
      : `Cancel Purchase Order #${orderId}?`;
  if (!confirm(msg)) return;

  try {
    const res = await apiFetch('/api/orders', {
      method: 'PUT',
      body: JSON.stringify({ id: orderId, action }),
    });
    document.getElementById('order-modal').classList.add('hidden');
    state.orders.activeDetail = null;
    await Promise.all([loadOrders(), loadBooks()]);
    showToast(
      action === 'approve'
        ? `Order #${orderId} approved & posted to Seller Khata (#${res.order.linked_record_id}).`
        : `Order #${orderId} cancelled.`,
      'success'
    );
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function printPurchaseOrder(orderData) {
  if (!orderData.items || !orderData.items.length) {
    showToast('Add at least one book to print the purchase order.', 'error');
    return;
  }

  let totalQty = 0;
  let grandTotal = 0;
  const rowsHtml = orderData.items
    .map((item, i) => {
      const qty = Number(item.quantity) || 0;
      totalQty += qty;
      grandTotal += Number(item.line_total) || 0;
      const titleFmt = getTextFormatting(item.title, item.language);
      return `
        <tr>
          <td class="center">${i + 1}</td>
          <td dir="${titleFmt.dir}" class="${titleFmt.cls}">${escapeHtml(item.title)}</td>
          <td class="num">${qty}</td>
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
        <div class="inv-seller-en">${escapeHtml(orderData.seller_name)}</div>
        ${orderData.seller_urdu_name ? `<div class="inv-seller-ur" dir="rtl">${escapeHtml(orderData.seller_urdu_name)}</div>` : ''}
        <div style="font-size: 9.5pt; color: #333; margin-top: 2px;">Publisher: Ibn al-Arabi Foundation</div>
      </div>
      <div class="inv-meta">
        <div class="inv-type-badge">Purchase Order</div>
        <div><strong>Invoice No:</strong> ${escapeHtml(orderData.invoice_no)}</div>
        <div><strong>Date:</strong> ${escapeHtml(orderData.order_date)}</div>
        ${orderData.status ? `<div><strong>Status:</strong> ${escapeHtml(orderData.status)}</div>` : ''}
      </div>
    </div>

    <table class="inv-table">
      <thead>
        <tr>
          <th class="center" style="width: 30px;">#</th>
          <th>Book Title (Ibn al-Arabi Foundation)</th>
          <th class="num" style="width: 60px;">Qty</th>
          <th class="num" style="width: 72px;">Price</th>
          <th class="num" style="width: 56px;">Disc %</th>
          <th class="num" style="width: 76px;">Net Price</th>
          <th class="num" style="width: 90px;">Total Price</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr class="inv-total-row">
          <td colspan="2" style="text-align: right;">GRAND TOTAL</td>
          <td class="num">${totalQty}</td>
          <td colspan="3"></td>
          <td class="num">${formatRs(grandTotal)}</td>
        </tr>
      </tfoot>
    </table>
    ${orderData.notes ? `<div class="inv-notes"><strong>Notes:</strong> ${escapeHtml(orderData.notes)}</div>` : ''}
  `;

  printWithDocumentTitle(`Kitab Khata - PO ${orderData.invoice_no}`);
}

// -------------------- Event Binding & Boot --------------------
function bindEvents() {
  // Top navigation tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  window.addEventListener('hashchange', () => switchView(resolveInitialView(), false));

  // Modal close buttons & backdrop clicks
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

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAutocomplete();
      document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => m.classList.add('hidden'));
    }
  });

  // Builder: seller select & discount buttons
  document.getElementById('builder-seller').addEventListener('change', updateSellerMetaHint);

  document.getElementById('btn-apply-seller-discount').addEventListener('click', () => {
    const seller = getSelectedBuilderSeller();
    if (!seller) return showToast('Select a seller first.', 'error');
    if (!state.builder.rows.length) return showToast('No book rows to update.', 'error');
    state.builder.rows.forEach((r) => {
      r.discount_percent = Number(seller.default_discount);
      recalculateRow(r);
    });
    renderBuilderTable();
    showToast(`Applied ${seller.default_discount}% seller default discount to all rows.`, 'success');
  });

  document.getElementById('btn-apply-publisher-discounts').addEventListener('click', () => {
    if (!state.builder.rows.length) return showToast('No book rows to update.', 'error');
    let updatedCount = 0;
    state.builder.rows.forEach((r) => {
      const pubDisc = getPublisherDiscountByName(r.publisher);
      if (pubDisc !== null) {
        r.discount_percent = pubDisc;
        recalculateRow(r);
        updatedCount += 1;
      }
    });
    renderBuilderTable();
    if (updatedCount > 0) {
      showToast(`Applied publisher discount to ${updatedCount} row(s).`, 'success');
    } else {
      showToast('No publisher discounts are set for the books in this table yet.');
    }
  });

  document.getElementById('btn-open-seller-modal').addEventListener('click', () => openSellerModal());
  document.getElementById('btn-new-record').addEventListener('click', resetBuilderToNew);

  // Builder: autocomplete search
  const searchInput = document.getElementById('book-search-input');
  searchInput.addEventListener('input', () => {
    applyAutoDir(searchInput);
    renderAutocomplete(searchInput.value);
  });

  searchInput.addEventListener('keydown', (e) => {
    const listEl = document.getElementById('book-autocomplete-list');
    if (listEl.classList.contains('hidden')) return;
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
    }
  });

  document.getElementById('book-autocomplete-list').addEventListener('click', (e) => {
    const itemEl = e.target.closest('.ac-item');
    if (!itemEl) return;
    const idx = Number(itemEl.dataset.acIndex);
    const book = state.autocomplete.matches[idx];
    if (book) addBookToBuilder(book);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.autocomplete-wrap')) {
      closeAutocomplete();
      closeOrderAutocomplete();
    }
  });

  // Builder: live line-item editing & remove
  const builderTbody = document.getElementById('builder-tbody');
  builderTbody.addEventListener('input', (e) => {
    const field = e.target.dataset.field;
    if (!field) return;
    const tr = e.target.closest('tr[data-uid]');
    if (!tr) return;
    const row = state.builder.rows.find((r) => r.uid === tr.dataset.uid);
    if (!row) return;

    row[field] = field === 'item_date' ? e.target.value : Number(e.target.value);
    recalculateRow(row);

    const discCell = tr.querySelector('[data-cell="discounted_price"]');
    const totalCell = tr.querySelector('[data-cell="line_total"]');
    if (discCell) discCell.textContent = formatRs(row.discounted_price);
    if (totalCell) totalCell.innerHTML = `<strong>${formatRs(row.line_total)}</strong>`;
    updateBuilderTotals();
  });

  builderTbody.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-remove-uid]');
    if (!removeBtn) return;
    state.builder.rows = state.builder.rows.filter((r) => r.uid !== removeBtn.dataset.removeUid);
    renderBuilderTable();
  });

  document.getElementById('btn-clear-rows').addEventListener('click', () => {
    if (!state.builder.rows.length) return;
    state.builder.rows = [];
    renderBuilderTable();
  });

  document.getElementById('btn-save-record').addEventListener('click', saveBuilderRecord);
  document.getElementById('btn-print-invoice').addEventListener('click', () =>
    printInvoice(buildInvoiceDataFromBuilder())
  );
  document.getElementById('btn-export-csv').addEventListener('click', () =>
    exportRecordCsv(buildInvoiceDataFromBuilder())
  );

  // Seller Modal Form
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
      portal_username: document.getElementById('seller-portal-username').value.trim(),
      portal_password: document.getElementById('seller-portal-password').value,
      portal_active: document.getElementById('seller-portal-active').checked,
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
      showToast(id ? 'Seller updated.' : 'Seller added.', 'success');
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
      if (!confirm('Delete this seller?')) return;
      try {
        await apiFetch(`/api/sellers?id=${delBtn.dataset.deleteSeller}`, { method: 'DELETE' });
        await loadSellers();
        renderManageSellersModal();
        showToast('Seller deleted.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  // Catalog: Publisher Discounts modal
  document
    .getElementById('btn-publisher-discounts')
    .addEventListener('click', openPublisherDiscountsModal);
  document
    .getElementById('btn-save-publisher-discounts')
    .addEventListener('click', saveAllPublisherDiscounts);

  // Catalog: Add Book form
  const addBookForm = document.getElementById('add-book-form');
  const newBookTitle = document.getElementById('new-book-title');
  const newBookPublisher = document.getElementById('new-book-publisher');
  const newBookDiscount = document.getElementById('new-book-discount');

  document.getElementById('btn-toggle-add-book').addEventListener('click', () => {
    addBookForm.classList.toggle('hidden');
    if (!addBookForm.classList.contains('hidden')) newBookTitle.focus();
  });

  document.getElementById('btn-cancel-add-book').addEventListener('click', () => {
    addBookForm.reset();
    addBookForm.classList.add('hidden');
  });

  newBookTitle.addEventListener('input', () => {
    applyAutoDir(newBookTitle);
    const val = newBookTitle.value;
    if (URDU_REGEX.test(val)) document.getElementById('new-book-language').value = 'ur';
    else if (RTL_REGEX.test(val)) document.getElementById('new-book-language').value = 'ar';
    else if (/[a-zA-Z]/.test(val)) document.getElementById('new-book-language').value = 'en';
  });

  newBookPublisher.addEventListener('input', () => {
    applyAutoDir(newBookPublisher);
    const existingDisc = getPublisherDiscountByName(newBookPublisher.value);
    if (existingDisc !== null) {
      newBookDiscount.value = existingDisc;
    }
  });

  addBookForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const publisher = newBookPublisher.value.trim();
    const rawDisc = newBookDiscount.value.trim();
    const payload = {
      title: newBookTitle.value.trim(),
      publisher,
      language: document.getElementById('new-book-language').value,
      retail_price: Number(document.getElementById('new-book-price').value),
      stock: Number(document.getElementById('new-book-stock').value) || 0,
    };
    if (publisher && rawDisc !== '') {
      payload.publisher_discount = Number(rawDisc);
    }

    try {
      await apiFetch('/api/books', { method: 'POST', body: JSON.stringify(payload) });
      addBookForm.reset();
      addBookForm.classList.add('hidden');
      await Promise.all([loadPublishers(), loadBooks()]);
      showToast('Book added to catalog.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Catalog: CSV import & filters
  document.getElementById('btn-download-sample-csv').addEventListener('click', downloadSampleCsv);
  document.getElementById('csv-file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file) await handleBulkCsvFile(file);
    e.target.value = '';
  });

  document.getElementById('btn-print-catalog').addEventListener('click', printCatalog);
  document.getElementById('catalog-search').addEventListener('input', renderCatalogTable);
  document.getElementById('catalog-publisher-filter').addEventListener('change', renderCatalogTable);
  document.getElementById('catalog-lang-filter').addEventListener('change', renderCatalogTable);

  // Catalog: inline Edit / Save / Cancel / Delete, Book Khata History & + Order
  document.getElementById('catalog-tbody').addEventListener('click', async (e) => {
    const orderBtn = e.target.closest('[data-add-to-order]');
    if (orderBtn) {
      const book = state.books.find((b) => b.id === Number(orderBtn.dataset.addToOrder));
      if (book) addBookToPurchaseOrder(book);
      return;
    }

    const historyBtn = e.target.closest('[data-book-history]');
    if (historyBtn) {
      openBookHistoryModal(Number(historyBtn.dataset.bookHistory));
      return;
    }

    if (state.user?.role !== 'admin') return;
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
      const tr = document.querySelector(`tr[data-edit-book-row="${id}"]`);
      if (!tr) return;

      const publisher = tr.querySelector('[data-edit-field="publisher"]').value.trim();
      const rawDisc = tr.querySelector('[data-edit-field="publisher_discount"]').value.trim();
      const payload = {
        id,
        title: tr.querySelector('[data-edit-field="title"]').value.trim(),
        publisher,
        language: tr.querySelector('[data-edit-field="language"]').value,
        stock: Number(tr.querySelector('[data-edit-field="stock"]').value) || 0,
        retail_price: Number(tr.querySelector('[data-edit-field="retail_price"]').value),
      };
      if (publisher) {
        payload.publisher_discount = rawDisc === '' ? null : Number(rawDisc);
      }

      try {
        await apiFetch('/api/books', { method: 'PUT', body: JSON.stringify(payload) });
        state.catalog.editingBookId = null;
        await Promise.all([loadPublishers(), loadBooks()]);
        showToast(
          publisher && rawDisc !== ''
            ? `Saved book & set ${publisher} discount to ${rawDisc}% across all titles.`
            : 'Book updated.',
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const delBtn = e.target.closest('[data-delete-book]');
    if (delBtn) {
      if (!confirm('Remove this book from the catalog?')) return;
      try {
        const res = await apiFetch(`/api/books?id=${delBtn.dataset.deleteBook}`, {
          method: 'DELETE',
        });
        await Promise.all([loadPublishers(), loadBooks()]);
        showToast(res.message || 'Book removed.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  // Auto-fill existing publisher discount when changing publisher during inline edit
  document.getElementById('catalog-tbody').addEventListener('input', (e) => {
    if (e.target.dataset.editField !== 'publisher') return;
    const tr = e.target.closest('tr[data-edit-book-row]');
    if (!tr) return;
    const discInput = tr.querySelector('[data-edit-field="publisher_discount"]');
    const existing = getPublisherDiscountByName(e.target.value);
    if (existing !== null && discInput) {
      discInput.value = existing;
    }
  });

  // Ledgers: filters & actions
  document.getElementById('ledger-seller-filter').addEventListener('change', loadLedgers);
  document.getElementById('ledger-month-filter').addEventListener('input', loadLedgers);
  document.getElementById('ledger-type-filter').addEventListener('change', loadLedgers);

  document.getElementById('btn-reset-ledger-filters').addEventListener('click', () => {
    document.getElementById('ledger-seller-filter').value = '';
    document.getElementById('ledger-month-filter').value = '';
    document.getElementById('ledger-type-filter').value = '';
    loadLedgers();
  });

  document.getElementById('seller-summary-grid').addEventListener('click', (e) => {
    if (state.user?.role === 'seller') return;
    const card = e.target.closest('[data-summary-seller]');
    if (!card) return;
    const select = document.getElementById('ledger-seller-filter');
    select.value = select.value === card.dataset.summarySeller ? '' : card.dataset.summarySeller;
    loadLedgers();
  });

  document.getElementById('ledgers-tbody').addEventListener('click', async (e) => {
    const printBtn = e.target.closest('[data-print-record]');
    if (printBtn) {
      e.stopPropagation();
      try {
        const detail = await apiFetch(`/api/records?id=${printBtn.dataset.printRecord}`);
        printInvoice(buildInvoiceDataFromDetail(detail));
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const viewBtn = e.target.closest('[data-view-record]');
    if (viewBtn) {
      e.stopPropagation();
      openRecordDetailModal(Number(viewBtn.dataset.viewRecord));
      return;
    }

    const row = e.target.closest('tr[data-open-record]');
    if (row) openRecordDetailModal(Number(row.dataset.openRecord));
  });

  // Record detail modal actions
  document.getElementById('btn-modal-print-record').addEventListener('click', () => {
    if (state.ledgers.activeDetail) {
      printInvoice(buildInvoiceDataFromDetail(state.ledgers.activeDetail));
    }
  });

  document.getElementById('btn-modal-csv-record').addEventListener('click', () => {
    if (state.ledgers.activeDetail) {
      exportRecordCsv(buildInvoiceDataFromDetail(state.ledgers.activeDetail));
    }
  });

  document.getElementById('btn-modal-edit-record').addEventListener('click', () => {
    if (!state.ledgers.activeDetail) return;
    const { record, items } = state.ledgers.activeDetail;
    document.getElementById('record-modal').classList.add('hidden');
    loadRecordIntoBuilder(record, items);
  });

  document.getElementById('btn-modal-delete-record').addEventListener('click', async () => {
    if (!state.ledgers.activeDetail) return;
    const id = state.ledgers.activeDetail.record.id;
    if (!confirm(`Permanently delete Ledger #${id}?`)) return;
    try {
      await apiFetch(`/api/records?id=${id}`, { method: 'DELETE' });
      document.getElementById('record-modal').classList.add('hidden');
      state.ledgers.activeDetail = null;
      if (state.builder.editingId === id) resetBuilderToNew();
      await Promise.all([loadLedgers(), loadBooks()]);
      showToast(`Record #${id} deleted.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Click a row in Book Khata History modal to open the full Ledger Detail modal
  document.getElementById('book-history-body').addEventListener('click', (e) => {
    const row = e.target.closest('tr[data-history-record]');
    if (!row) return;
    document.getElementById('book-history-modal').classList.add('hidden');
    openRecordDetailModal(Number(row.dataset.historyRecord));
  });

  // Purchase Orders: draft actions, autocomplete & history table
  document.getElementById('btn-go-to-order').addEventListener('click', () => switchView('orders'));
  document.getElementById('btn-gen-invoice').addEventListener('click', () => {
    document.getElementById('order-invoice-no').value = suggestInvoiceNo();
  });
  document.getElementById('btn-clear-order').addEventListener('click', () => {
    state.orders.draftItems = [];
    renderOrderDraftTable();
  });

  const orderSearchInput = document.getElementById('order-book-search');
  orderSearchInput.addEventListener('input', () => {
    applyAutoDir(orderSearchInput);
    renderOrderAutocomplete(orderSearchInput.value);
  });
  orderSearchInput.addEventListener('keydown', (e) => {
    const listEl = document.getElementById('order-autocomplete-list');
    if (listEl.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      highlightOrderAutocomplete(state.orders.acIndex + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlightOrderAutocomplete(state.orders.acIndex - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = state.orders.acMatches[state.orders.acIndex];
      if (chosen) addBookToPurchaseOrder(chosen);
    }
  });

  document.getElementById('order-autocomplete-list').addEventListener('click', (e) => {
    const itemEl = e.target.closest('.ac-item');
    if (!itemEl) return;
    const idx = Number(itemEl.dataset.orderAcIndex);
    const book = state.orders.acMatches[idx];
    if (book) addBookToPurchaseOrder(book);
  });

  document.getElementById('order-draft-tbody').addEventListener('input', (e) => {
    const bookId = Number(e.target.dataset.orderQty);
    if (!bookId) return;
    const item = state.orders.draftItems.find((r) => r.book_id === bookId);
    if (!item) return;
    item.quantity = Math.max(1, Math.round(Number(e.target.value) || 1));
    item.line_total = item.discounted_price * item.quantity;
    const cell = document.querySelector(`[data-order-line-total="${bookId}"]`);
    if (cell) cell.innerHTML = `<strong>${formatRs(item.line_total)}</strong>`;
    updateOrderDraftTotals();
  });

  document.getElementById('order-draft-tbody').addEventListener('click', (e) => {
    const rmBtn = e.target.closest('[data-remove-order-book]');
    if (!rmBtn) return;
    const bookId = Number(rmBtn.dataset.removeOrderBook);
    state.orders.draftItems = state.orders.draftItems.filter((r) => r.book_id !== bookId);
    renderOrderDraftTable();
  });

  document.getElementById('btn-submit-order').addEventListener('click', submitPurchaseOrder);
  document.getElementById('btn-print-draft-order').addEventListener('click', () => {
    const isAdmin = state.user?.role === 'admin';
    const sellerId = isAdmin
      ? Number(document.getElementById('order-seller').value)
      : Number(state.user?.seller_id);
    const seller = state.sellers.find((s) => s.id === sellerId);
    printPurchaseOrder({
      seller_name: seller ? seller.name : state.user?.seller_name || 'Seller',
      seller_urdu_name: seller ? seller.urdu_name : state.user?.seller_urdu_name || '',
      invoice_no: document.getElementById('order-invoice-no').value.trim() || 'DRAFT',
      order_date: document.getElementById('order-date').value || todayISO(),
      notes: document.getElementById('order-notes').value.trim(),
      items: state.orders.draftItems,
    });
  });

  document.getElementById('orders-seller-filter').addEventListener('change', loadOrders);
  document.getElementById('orders-status-filter').addEventListener('change', loadOrders);

  document.getElementById('orders-tbody').addEventListener('click', (e) => {
    const approveBtn = e.target.closest('[data-approve-order]');
    if (approveBtn) {
      e.stopPropagation();
      handleOrderAction(Number(approveBtn.dataset.approveOrder), 'approve');
      return;
    }
    const cancelBtn = e.target.closest('[data-cancel-order]');
    if (cancelBtn) {
      e.stopPropagation();
      handleOrderAction(Number(cancelBtn.dataset.cancelOrder), 'cancel');
      return;
    }
    const viewBtn = e.target.closest('[data-view-order]');
    if (viewBtn) {
      e.stopPropagation();
      openOrderDetailModal(Number(viewBtn.dataset.viewOrder));
      return;
    }
    const row = e.target.closest('tr[data-open-order]');
    if (row) openOrderDetailModal(Number(row.dataset.openOrder));
  });

  document.getElementById('btn-modal-print-order').addEventListener('click', () => {
    if (state.orders.activeDetail) {
      printPurchaseOrder({
        ...state.orders.activeDetail.order,
        items: state.orders.activeDetail.items,
      });
    }
  });
  document.getElementById('btn-modal-approve-order').addEventListener('click', () => {
    if (state.orders.activeDetail) {
      handleOrderAction(state.orders.activeDetail.order.id, 'approve');
    }
  });
  document.getElementById('btn-modal-cancel-order').addEventListener('click', () => {
    if (state.orders.activeDetail) {
      handleOrderAction(state.orders.activeDetail.order.id, 'cancel');
    }
  });

  // Authentication forms & user bar actions
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    const btn = document.getElementById('btn-login-submit');
    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = 'Signing in...';

    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: document.getElementById('login-username').value.trim(),
          password: document.getElementById('login-password').value,
        }),
      });
      await enterAuthenticatedApp(res.user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  });

  document.getElementById('setup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('setup-error');
    const btn = document.getElementById('btn-setup-submit');
    errEl.classList.add('hidden');

    const password = document.getElementById('setup-password').value;
    const confirm = document.getElementById('setup-password-confirm').value;
    if (password !== confirm) {
      errEl.textContent = 'Passwords do not match.';
      errEl.classList.remove('hidden');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Creating account...';
    try {
      const res = await apiFetch('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({
          username: document.getElementById('setup-username').value.trim(),
          display_name: document.getElementById('setup-display-name').value.trim(),
          password,
        }),
      });
      showToast('Admin account created.', 'success');
      await enterAuthenticatedApp(res.user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create Admin Account & Sign In';
    }
  });

  document.getElementById('btn-logout').addEventListener('click', handleLogout);

  document.getElementById('btn-change-password').addEventListener('click', () => {
    document.getElementById('change-password-form').reset();
    document.getElementById('change-password-modal').classList.remove('hidden');
    document.getElementById('cp-current').focus();
  });

  document.getElementById('change-password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const currentPassword = document.getElementById('cp-current').value;
    const newPassword = document.getElementById('cp-new').value;
    const confirmPassword = document.getElementById('cp-confirm').value;
    if (newPassword !== confirmPassword) {
      return showToast('New passwords do not match.', 'error');
    }

    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      document.getElementById('change-password-modal').classList.add('hidden');
      showToast('Password updated.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function init() {
  bindEvents();
  document.getElementById('builder-month').value = currentMonthLabel();
  document.getElementById('builder-date').value = todayISO();

  try {
    const auth = await apiFetch('/api/auth/me');
    if (auth.authenticated && auth.user) {
      await enterAuthenticatedApp(auth.user);
    } else {
      showAuthScreen(auth.needs_admin_setup);
    }
  } catch (err) {
    showAuthScreen(false);
    showToast(err.message, 'error');
  }
}

document.addEventListener('DOMContentLoaded', init);