/* ==========================================================================
   KitabLedger Frontend Application (Vanilla ES6+, Zero Dependencies)
   ========================================================================== */

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const URDU_REGEX = /[پٹچڈڑژکگںہھےی]/;

const state = {
  user: null,
  needsAdminSetup: false,
  activeView: 'dashboard',
  sellers: [],
  books: [],
  publishers: [],
  dashboard: {
    period: '',
    records: [],
  },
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
    sortBy: '',
    sortDir: 'asc',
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
    weightManual: false,
    deliveryManual: false,
  },
  account: {
    selectedSellerId: null,
    txFilter: 'all',
    txMonth: '',
    data: null,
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
  if (num < 0) {
    return `-Rs ${Math.abs(num).toLocaleString('en-US')}`;
  }
  return `Rs ${num.toLocaleString('en-US')}`;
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
    const msg = data.error || `Request failed (${res.status})`;
    throw new Error(data.details && !msg.includes(data.details) ? `${msg}: ${data.details}` : msg);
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
  state.account.selectedSellerId = null;
  state.account.data = null;
  document.getElementById('editing-banner').classList.add('hidden');
  document.getElementById('ledger-seller-filter').value = '';
  document.getElementById('ledger-month-filter').value = '';
  document.getElementById('ledger-type-filter').value = '';
  document.getElementById('catalog-search').value = '';
  document.getElementById('catalog-publisher-filter').value = '';
  document.getElementById('catalog-lang-filter').value = '';
  const sortEl = document.getElementById('catalog-sort');
  if (sortEl) sortEl.value = '';
  state.catalog.sortBy = '';
  state.catalog.sortDir = 'asc';
  state.dashboard.period = '';
  state.dashboard.records = [];
  document.getElementById('btn-print-catalog').classList.add('hidden');
  document.getElementById('catalog-order-banner').classList.add('hidden');
  document.getElementById('order-invoice-no').value = '';
  document.getElementById('order-notes').value = '';
  document.getElementById('order-book-search').value = '';
  document.getElementById('orders-seller-filter').value = '';
  document.getElementById('orders-status-filter').value = '';
  document.getElementById('orders-tbody').innerHTML = '';
  document.getElementById('customers-directory-tbody').innerHTML = '';
  const unifiedTbody = document.getElementById('panel-unified-tbody');
  if (unifiedTbody) unifiedTbody.innerHTML = '';
  const poSumEl = document.getElementById('panel-po-summary');
  if (poSumEl) poSumEl.innerHTML = '';
  const topBooksEl = document.getElementById('panel-top-books');
  if (topBooksEl) topBooksEl.innerHTML = '';
  const utilEl = document.getElementById('panel-credit-utilization');
  if (utilEl) utilEl.innerHTML = '';
  state.account.txFilter = 'all';
  state.account.txMonth = '';
  document.getElementById('seller-financial-panel').classList.add('hidden');
  document.getElementById('admin-customers-card').classList.add('hidden');
  document.getElementById('stmt-from-date').value = '';
  document.getElementById('stmt-to-date').value = '';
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

  // Tabs visibility & role-scoped ordering
  const coreNav = document.querySelector('.tabs-core');
  const ledgerNav = document.querySelector('.tabs-ledger');
  const dashboardTab = document.querySelector('.tab-btn[data-view="dashboard"]');
  const builderTab = document.querySelector('.tab-btn[data-view="builder"]');
  const catalogTab = document.querySelector('.tab-btn[data-view="catalog"]');
  const ledgersTab = document.querySelector('.tab-btn[data-view="ledgers"]');
  const ordersTab = document.querySelector('.tab-btn[data-view="orders"]');
  const accountTab = document.querySelector('.tab-btn[data-view="account"]');
  const manualTab = document.querySelector('.tab-btn[data-view="manual"]');
  if (dashboardTab) dashboardTab.classList.toggle('hidden', !isAdmin);
  builderTab.classList.toggle('hidden', !isAdmin);
  catalogTab.classList.remove('hidden');
  ledgersTab.textContent = isAdmin ? 'Seller Khata' : 'My Ledgers';
  ordersTab.classList.remove('hidden');
  accountTab.textContent = isAdmin ? 'Accounts & Statements' : 'Seller Dashboard';
  accountTab.classList.remove('hidden');

  if (!isAdmin && coreNav && accountTab) {
    coreNav.insertBefore(accountTab, catalogTab);
  } else if (isAdmin && ledgerNav && accountTab && manualTab) {
    ledgerNav.insertBefore(accountTab, manualTab);
  }

  // Catalog view controls (read-only + order for sellers; no global catalog management)
  catalogTab.textContent = isAdmin ? 'Master Book Catalog' : 'Book Catalog';
  document.getElementById('catalog-admin-actions').classList.toggle('hidden', !isAdmin);
  document.getElementById('catalog-publisher-filter').classList.toggle('hidden', !isAdmin);
  const catalogHeading = document.getElementById('catalog-heading');
  if (catalogHeading) {
    catalogHeading.textContent = isAdmin ? 'Master Book Catalog' : 'Ibn al-Arabi Foundation Catalog';
  }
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
    const sellerTarget = ['catalog', 'ledgers', 'orders', 'account'].includes(initial)
      ? initial
      : 'account';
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
function setMobileMenuOpen(isOpen) {
  const controls = document.getElementById('topbar-controls');
  const btn = document.getElementById('btn-mobile-menu');
  if (!controls || !btn) return;
  const open = Boolean(isOpen);
  controls.classList.toggle('is-open', open);
  btn.classList.toggle('is-open', open);
  btn.setAttribute('aria-expanded', String(open));
}

function updateMobileActiveViewLabel() {
  const labelEl = document.getElementById('mobile-active-view');
  if (!labelEl) return;
  const activeBtn = document.querySelector('.tab-btn.active');
  labelEl.textContent = activeBtn ? activeBtn.textContent.trim() : '';
}

function switchView(viewName, updateHash = true) {
  const isSeller = state.user?.role === 'seller';
  const valid = isSeller
    ? ['account', 'catalog', 'ledgers', 'orders', 'manual']
    : ['dashboard', 'builder', 'catalog', 'ledgers', 'orders', 'account', 'manual'];
  const fallback = isSeller ? 'account' : 'dashboard';
  const target = valid.includes(viewName) ? viewName : fallback;
  state.activeView = target;

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const isActive = btn.dataset.view === target;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });
  updateMobileActiveViewLabel();
  setMobileMenuOpen(false);

  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('hidden', sec.id !== `view-${target}`);
    sec.classList.toggle('active', sec.id === `view-${target}`);
  });

  if (updateHash) {
    const hashPath =
      target === 'dashboard' ? '#/' : target === 'builder' ? '#/record-builder' : `#/${target}`;
    if (window.location.hash !== hashPath) {
      history.replaceState(null, '', hashPath);
    }
  }

  if (target === 'dashboard') {
    loadDashboard();
  } else if (target === 'catalog') {
    renderCatalogTable();
  } else if (target === 'ledgers') {
    loadLedgers();
  } else if (target === 'orders') {
    renderOrderDraftTable();
    loadOrders();
  } else if (target === 'account') {
    loadAccountView();
  }
}

function resolveInitialView() {
  const hash = window.location.hash.replace(/^#\/?/, '').trim();
  const path = window.location.pathname.replace(/^\/+/, '').trim();
  if (hash === 'record-builder' || path === 'record-builder' || hash === 'builder' || path === 'builder') {
    return 'builder';
  }
  if (hash === 'catalog' || path === 'catalog') return 'catalog';
  if (hash === 'ledgers' || path === 'ledgers') return 'ledgers';
  if (hash === 'orders' || path === 'orders') return 'orders';
  const accMatch = /^account\/(\d+)$/.exec(hash);
  if (accMatch) {
    if (state.user?.role === 'admin') {
      state.account.selectedSellerId = Number(accMatch[1]);
    }
    return 'account';
  }
  if (hash === 'account' || path === 'account' || hash === 'seller-dashboard' || path === 'seller-dashboard') {
    return 'account';
  }
  if (hash === 'manual' || path === 'manual') return 'manual';
  return 'dashboard';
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
  const books = data.books || [];
  state.books =
    state.user?.role === 'seller' ? books.filter((b) => isIbnAlArabiBook(b)) : books;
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
  const accountSellerSelect = document.getElementById('account-seller-select');
  const prevBuilderVal = builderSelect.value;
  const prevLedgerVal = ledgerSelect.value;
  const prevOrderVal = orderSelect.value;
  const prevOrdersFilterVal = ordersFilterSelect.value;
  const prevAccountVal = accountSellerSelect ? accountSellerSelect.value : '';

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
  if (accountSellerSelect) {
    accountSellerSelect.innerHTML = `<option value="">-- Jump to Seller Panel --</option>${optionsHtml}`;
  }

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

  if (accountSellerSelect) {
    const targetAcc = state.account.selectedSellerId || prevAccountVal;
    if (targetAcc && state.sellers.some((s) => String(s.id) === String(targetAcc))) {
      accountSellerSelect.value = String(targetAcc);
    }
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
  document.getElementById('seller-email').value = seller ? seller.email || '' : '';
  document.getElementById('seller-address').value = seller ? seller.address || '' : '';
  document.getElementById('seller-opening-balance').value = seller
    ? Number(seller.opening_balance || 0)
    : 0;
  document.getElementById('seller-credit-limit').value = seller
    ? Number(seller.credit_limit ?? 50000)
    : 50000;
  document.getElementById('seller-enforce-limit').checked = Boolean(
    seller && (seller.enforce_credit_limit === true || seller.enforce_credit_limit === 1)
  );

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
    tbody.innerHTML = '<tr class="empty-row"><td colspan="8">No sellers found.</td></tr>';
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
      const bal = Number(s.balance_due || 0);
      return `
        <tr>
          <td><strong>${escapeHtml(s.name)}</strong></td>
          <td dir="${urFmt.dir}" class="${urFmt.cls}">${escapeHtml(s.urdu_name || '—')}</td>
          <td>${escapeHtml(s.city || '—')}</td>
          <td class="num-cell">${s.default_discount}%</td>
          <td class="num">${escapeHtml(s.phone || '—')}</td>
          <td class="num-cell ${bal > 0 ? 'text-danger' : ''}"><strong>${formatRs(bal)}</strong></td>
          <td>${loginBadge}</td>
          <td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-open-seller-panel="${s.id}">Panel</button>
              <button type="button" class="btn btn-secondary btn-sm" data-edit-seller="${s.id}">Edit</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-delete-seller="${s.id}">Delete</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

// -------------------- View 0: Executive Dashboard --------------------
function populateDashboardPeriodFilter() {
  const select = document.getElementById('dash-period-filter');
  if (!select) return;
  const currentMonth = currentMonthLabel();
  const seen = new Map();
  seen.set(currentMonth.toLowerCase(), currentMonth);
  for (const r of state.dashboard.records || []) {
    const lbl = String(r.month_label || '').trim();
    if (lbl && !seen.has(lbl.toLowerCase())) {
      seen.set(lbl.toLowerCase(), lbl);
    }
  }
  const prev = state.dashboard.period || currentMonth;
  const options = Array.from(seen.values())
    .map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`)
    .join('');
  select.innerHTML = `${options}<option value="__ALL__">All Time</option>`;

  if (prev === '__ALL__') {
    select.value = '__ALL__';
  } else {
    const match = Array.from(seen.values()).find((m) => m.toLowerCase() === prev.toLowerCase());
    select.value = match || currentMonth;
  }
  state.dashboard.period = select.value;
}

async function loadDashboard() {
  if (state.user?.role !== 'admin') return;
  try {
    const [recordsRes, ordersRes] = await Promise.all([
      apiFetch('/api/records'),
      apiFetch('/api/orders'),
      state.sellers.length ? Promise.resolve() : loadSellers(),
      state.books.length ? Promise.resolve() : loadBooks(),
    ]);
    state.dashboard.records = recordsRes.records || [];
    state.orders.list = ordersRes.orders || [];
    populateDashboardPeriodFilter();
    renderDashboard();
  } catch (err) {
    showToast(err.message || 'Failed to load dashboard.', 'error');
  }
}

function renderDashboard() {
  const period = state.dashboard.period || currentMonthLabel();
  const isAllTime = period === '__ALL__';
  const allRecords = state.dashboard.records || [];
  const periodRecords = isAllTime
    ? allRecords
    : allRecords.filter(
        (r) => String(r.month_label || '').trim().toLowerCase() === period.toLowerCase()
      );

  // 1. KPI: Net Khata Balance
  let receivable = 0;
  let payable = 0;
  for (const s of state.sellers || []) {
    const bal = Number(s.balance_due || 0);
    const credit = Number(s.unused_credits || 0);
    if (bal > 0) receivable += bal;
    if (bal < 0) payable += Math.abs(bal);
    if (credit > 0) payable += credit;
  }
  const netKhata = receivable - payable;
  const khataMainEl = document.getElementById('dash-kpi-khata-main');
  khataMainEl.textContent = formatRs(netKhata);
  khataMainEl.className = `dash-kpi-value ${netKhata >= 0 ? 'dash-text-emerald' : 'dash-text-rose'}`;
  document.getElementById('dash-kpi-khata-sub').innerHTML = `
    <span>Receivable: <strong class="dash-text-emerald">${formatRs(receivable)}</strong></span>
    <span>Payable: <strong class="dash-text-rose">${formatRs(payable)}</strong></span>
  `;

  // 2. KPI: Monthly Sales & Purchases
  let salesVal = 0;
  let purchasesVal = 0;
  let totalCopies = 0;
  for (const r of periodRecords) {
    const val = Number(r.grand_total || 0);
    totalCopies += Number(r.total_copies || 0);
    if (String(r.record_type || '').trim().toLowerCase() === 'sale') {
      salesVal += val;
    } else {
      purchasesVal += val;
    }
  }
  document.getElementById('dash-kpi-monthly-main').textContent = formatRs(salesVal + purchasesVal);
  document.getElementById('dash-kpi-monthly-sub').innerHTML = `
    <span>Sales: <strong>${formatRs(salesVal)}</strong></span>
    <span>Purchases: <strong>${formatRs(purchasesVal)}</strong></span>
    <span>${totalCopies.toLocaleString('en-PK')} copies</span>
  `;

  // 3. KPI: Open Purchase Orders
  const openOrders = (state.orders.list || []).filter(
    (o) => o.status === 'Pending' || o.invoice_status === 'Partial'
  );
  const openOrdersVal = openOrders.reduce(
    (sum, o) => sum + (o.status === 'Approved' ? Number(o.balance_due || 0) : Number(o.grand_total || 0)),
    0
  );
  document.getElementById('dash-kpi-orders-main').textContent = String(openOrders.length);
  document.getElementById('dash-kpi-orders-sub').innerHTML = `
    <span>Pending / Partial value: <strong>${formatRs(openOrdersVal)}</strong></span>
  `;

  // 4. KPI: Master Book Catalog
  const totalBooks = (state.books || []).length;
  const lowStockBooks = (state.books || []).filter((b) => Number(b.stock || 0) < 5);
  document.getElementById('dash-kpi-catalog-main').textContent = totalBooks.toLocaleString('en-PK');
  document.getElementById('dash-kpi-catalog-sub').innerHTML = `
    <span>Active titles</span>
    <span class="dash-text-amber"><strong>${lowStockBooks.length}</strong> low stock (&lt; 5)</span>
  `;

  // Middle Left: Top 5 Seller & Party Balances
  const topSellersEl = document.getElementById('dash-top-sellers');
  const sortedSellers = [...(state.sellers || [])].sort(
    (a, b) =>
      Number(b.balance_due || 0) - Number(a.balance_due || 0) ||
      Number(b.unused_credits || 0) - Number(a.unused_credits || 0) ||
      String(a.name || '').localeCompare(String(b.name || ''))
  );
  const topSellers = sortedSellers.slice(0, 5);
  if (!topSellers.length) {
    topSellersEl.innerHTML = '<p class="muted">No sellers found yet.</p>';
  } else {
    topSellersEl.innerHTML = topSellers
      .map((s) => {
        const bal = Number(s.balance_due || 0);
        const credit = Number(s.unused_credits || 0);
        const badgeHtml = s.over_credit_limit
          ? '<span class="badge badge-overdue">&#9888; Over Limit</span>'
          : bal > 0
            ? '<span class="badge badge-due">Due</span>'
            : credit > 0
              ? '<span class="badge badge-sale">Credit</span>'
              : '<span class="badge">Settled</span>';
        const amountStr = bal > 0 ? formatRs(bal) : credit > 0 ? `-${formatRs(credit)}` : 'Rs 0';
        const amountCls = bal > 0 ? 'dash-text-rose' : credit > 0 ? 'dash-text-emerald' : '';
        return `
          <div class="dash-row-item">
            <div class="dash-row-main">
              <div class="dash-row-title">
                <span>${escapeHtml(s.name)}</span>
                ${s.urdu_name ? `<span class="font-urdu muted" dir="rtl">${escapeHtml(s.urdu_name)}</span>` : ''}
              </div>
              <div class="dash-row-sub">${escapeHtml(s.city || 'No city')}</div>
            </div>
            <div class="dash-seller-right">
              <div class="dash-seller-balance-wrap">
                ${badgeHtml}
                <div class="dash-seller-balance num ${amountCls}">${amountStr}</div>
              </div>
              <div class="dash-row-actions">
                <button type="button" class="btn btn-ghost btn-sm" data-dash-open-account="${s.id}">Seller Account</button>
                <button type="button" class="btn btn-ghost btn-sm" data-dash-view-ledger="${s.id}">View Ledger</button>
                <button type="button" class="btn btn-secondary btn-sm" data-dash-settle-seller="${s.id}">Settle / Record</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Middle Right Top: Up to 4 Pending / Partial Purchase Orders
  const openOrdersEl = document.getElementById('dash-open-orders');
  const topOrders = openOrders.slice(0, 4);
  if (!topOrders.length) {
    openOrdersEl.innerHTML = '<p class="muted">No open or pending purchase orders.</p>';
  } else {
    openOrdersEl.innerHTML = topOrders
      .map((o) => {
        const statusLabel = o.invoice_status === 'Partial' ? 'Partial' : 'Pending';
        const statusCls = statusLabel === 'Partial' ? 'badge-due' : 'badge-period';
        return `
          <div class="dash-row-item is-clickable" data-dash-open-order="${o.id}" role="button" tabindex="0">
            <div class="dash-row-main">
              <div class="dash-row-title">
                <span>#${escapeHtml(o.invoice_no)}</span>
                <span class="badge ${statusCls}">${statusLabel}</span>
              </div>
              <div class="dash-row-sub">${escapeHtml(o.seller_name)} • ${escapeHtml(o.order_date)}</div>
            </div>
            <div class="dash-row-right">
              <strong class="num">${formatRs(o.grand_total)}</strong>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Middle Right Bottom: Up to 4 Low Stock Books
  const lowStockEl = document.getElementById('dash-low-stock');
  const lowestBooks = [...(state.books || [])]
    .sort((a, b) => Number(a.stock || 0) - Number(b.stock || 0))
    .slice(0, 4);
  if (!lowestBooks.length) {
    lowStockEl.innerHTML = '<p class="muted">No books in catalog yet.</p>';
  } else {
    lowStockEl.innerHTML = lowestBooks
      .map((b) => {
        const titleFmt = getTextFormatting(b.title, b.language);
        const stockNum = Number(b.stock || 0);
        const stockCls =
          stockNum > 0 ? 'badge-stock-ok' : stockNum < 0 ? 'badge-stock-low' : 'badge-stock-zero';
        const canOrder = isIbnAlArabiBook(b);
        return `
          <div class="dash-row-item">
            <div class="dash-row-main">
              <div class="dash-row-title">
                <span dir="${titleFmt.dir}" class="${titleFmt.cls}">${escapeHtml(b.title)}</span>
              </div>
              <div class="dash-row-sub">${escapeHtml(b.publisher || 'No publisher')} • ${formatRs(b.retail_price)}</div>
            </div>
            <div class="dash-row-right">
              <span class="badge ${stockCls}">Stock: ${stockNum}</span>
              ${
                canOrder
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-dash-order-book="${b.id}">+ Order</button>`
                  : `<button type="button" class="btn btn-ghost btn-sm" data-dash-goto="catalog">Catalog</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Bottom Row: 5 Most Recent Monthly Records
  const recentSub = document.getElementById('dash-recent-subtitle');
  if (recentSub) {
    recentSub.textContent = isAllTime
      ? 'Most recent saved records across all periods'
      : `Most recent saved records for ${period}`;
  }
  const recentTbody = document.getElementById('dash-recent-tbody');
  const recentRows = periodRecords.slice(0, 5);
  if (!recentRows.length) {
    recentTbody.innerHTML = `<tr class="empty-row"><td colspan="6">No monthly records found for ${escapeHtml(isAllTime ? 'any period' : period)}.</td></tr>`;
  } else {
    recentTbody.innerHTML = recentRows
      .map((r) => {
        const displayType = formatRecordTypeForRole(r.record_type);
        const isSale = displayType === 'Sale';
        return `
          <tr>
            <td class="num">${escapeHtml(r.record_date)}</td>
            <td>
              <strong>${escapeHtml(r.seller_name)}</strong>
              ${r.seller_urdu_name ? `<div class="muted font-urdu" dir="rtl" style="font-size:12px; line-height:1.6;">${escapeHtml(r.seller_urdu_name)}</div>` : ''}
            </td>
            <td><span class="badge ${isSale ? 'badge-sale' : 'badge-purchase'}">${escapeHtml(displayType)}</span></td>
            <td class="num-cell">${Number(r.total_copies || 0).toLocaleString('en-PK')}</td>
            <td class="num-cell"><strong>${formatRs(r.grand_total)}</strong></td>
            <td class="text-right">
              <div class="row-actions">
                <button type="button" class="btn btn-ghost btn-sm" data-dash-print-record="${r.id}">Print A4</button>
                <button type="button" class="btn btn-secondary btn-sm" data-dash-csv-record="${r.id}">Export CSV</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }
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
    loadSellers().catch(() => {});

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
  const mappingFilter = document.getElementById('catalog-mapping-filter')?.value || '';
  const hasFilter = Boolean(search || publisherFilter || langFilter || mappingFilter);

  const filtered = state.books.filter((b) => {
    if (langFilter && b.language !== langFilter) return false;
    if (
      publisherFilter &&
      String(b.publisher || '').trim().toLowerCase() !== publisherFilter.toLowerCase()
    ) {
      return false;
    }
    if (mappingFilter === 'unmapped' && (b.wc_product_id || b.isbn_gtin)) return false;
    if (mappingFilter === 'no_wc_id' && b.wc_product_id) return false;
    if (mappingFilter === 'negative_stock' && Number(b.stock || 0) >= 0) return false;
    if (mappingFilter === 'zero_or_neg' && Number(b.stock || 0) > 0) return false;
    if (
      search &&
      !b.title.toLowerCase().includes(search) &&
      !(b.publisher || '').toLowerCase().includes(search) &&
      !(b.isbn_gtin || '').toLowerCase().includes(search) &&
      !String(b.wc_product_id || '').includes(search)
    ) {
      return false;
    }
    return true;
  });

  const { sortBy, sortDir } = state.catalog;
  if (sortBy) {
    const mult = sortDir === 'desc' ? -1 : 1;
    const cmpText = (a, b) =>
      String(a || '').localeCompare(String(b || ''), undefined, {
        sensitivity: 'base',
        numeric: true,
      });

    filtered.sort((a, b) => {
      let diff = 0;
      if (sortBy === 'title') {
        diff = cmpText(a.title, b.title);
      } else if (sortBy === 'publisher') {
        const pa = String(a.publisher || '').trim();
        const pb = String(b.publisher || '').trim();
        if (!pa && pb) return 1;
        if (pa && !pb) return -1;
        diff = cmpText(pa, pb) || cmpText(a.title, b.title);
      } else if (sortBy === 'stock') {
        diff = Number(a.stock || 0) - Number(b.stock || 0);
      } else if (sortBy === 'khata_copies') {
        diff = Number(a.khata_copies || 0) - Number(b.khata_copies || 0);
      } else if (sortBy === 'retail_price') {
        diff = Number(a.retail_price || 0) - Number(b.retail_price || 0);
      }
      if (diff !== 0) return diff * mult;
      return cmpText(a.title, b.title);
    });
  }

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

function updateCatalogSortUI() {
  const { sortBy, sortDir } = state.catalog;
  const sortSelect = document.getElementById('catalog-sort');
  if (sortSelect) {
    sortSelect.value = sortBy ? `${sortBy}:${sortDir}` : '';
  }
  document.querySelectorAll('#catalog-table .th-sort-btn[data-sort-key]').forEach((btn) => {
    const key = btn.dataset.sortKey;
    const isActive = key === sortBy;
    btn.classList.toggle('is-active', isActive);
    const ind = btn.querySelector('.sort-ind');
    if (ind) {
      ind.textContent = isActive ? (sortDir === 'desc' ? '▼' : '▲') : '⇅';
    }
    const th = btn.closest('th');
    if (th) {
      th.setAttribute('aria-sort', isActive ? (sortDir === 'desc' ? 'descending' : 'ascending') : 'none');
    }
  });
}

function renderCatalogTable() {
  updateCatalogSortUI();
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
      `<tr class="empty-row"><td colspan="12">No books match your search criteria.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((book, idx) => {
      const titleFmt = getTextFormatting(book.title, book.language);
      const pubFmt = getTextFormatting(book.publisher, book.language);
      const stockNum = Number(book.stock || 0);
      const weightKg = Math.max(0, Number(book.weight_grams || 0)) / 1000;
      const khataNum = Number(book.khata_copies || 0);
      const isbnVal = book.isbn_gtin || '';
      const wcIdVal = book.wc_product_id ? Number(book.wc_product_id) : '';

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
            <td>
              <input type="text" class="control control-inline num" style="width: 135px;" placeholder="ISBN / GTIN" data-edit-field="isbn_gtin" value="${escapeHtml(isbnVal)}" />
            </td>
            <td class="text-right">
              <input type="number" class="control control-inline control-num" style="width: 80px;" min="1" step="1" placeholder="WC ID" data-edit-field="wc_product_id" value="${wcIdVal}" />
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
            <td class="text-right">
              <input type="number" class="control control-inline control-num" style="width: 78px;" min="0" step="0.01" data-edit-field="weight_kg" value="${weightKg > 0 ? weightKg.toFixed(2) : 0}" />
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
          <td class="num">${isbnVal ? escapeHtml(isbnVal) : '<span class="muted">—</span>'}</td>
          <td class="num-cell">${wcIdVal ? `<span class="badge">${wcIdVal}</span>` : '<span class="muted">—</span>'}</td>
          <td class="num-cell" title="${book.publisher ? 'Publisher-level discount' : 'Assign a publisher to set a publisher discount'}">
            ${book.publisher && book.publisher_discount !== null && book.publisher_discount !== undefined ? `<span class="badge">${discDisplay}</span>` : `<span class="muted">${discDisplay}</span>`}
          </td>
          <td><span class="badge badge-${book.language}">${book.language.toUpperCase()}</span></td>
          <td class="num-cell"><span class="badge ${stockCls}">${stockNum}</span></td>
          <td class="num-cell">${weightKg > 0 ? `${weightKg.toFixed(2)} kg` : '<span class="muted">—</span>'}</td>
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

    const idxIsbn = hasHeader
      ? firstLower.findIndex((h) => h.includes('isbn') || h.includes('gtin') || h.includes('ean') || h.includes('upc'))
      : -1;
    const idxWcId = hasHeader
      ? firstLower.findIndex((h) => h === 'wc_product_id' || h === 'wc_id' || h.includes('woocommerce'))
      : -1;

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
      if (idxIsbn >= 0 && cols[idxIsbn] !== undefined && cols[idxIsbn] !== '') {
        item.isbn_gtin = cols[idxIsbn];
      }
      if (idxWcId >= 0 && cols[idxWcId] !== undefined && cols[idxWcId] !== '') {
        item.wc_product_id = cols[idxWcId];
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
    ['Publisher', 'Title', 'Price', 'Language', 'Discount', 'Stock', 'ISBN / GTIN', 'WC_Product_ID'],
    ['Suhail Academy', 'A Complete Guide to Understanding Islam', '1600', 'en', '35', '10', '978-969-519-198-9', '8057'],
    ['Mushtaq Book Corner', 'انسان کامل — Insan-e-Kamil', '600', 'ur', '40', '5', '', ''],
    ['Darussalam', 'رياض الصالحين', '1900', 'ar', '30', '8', '', ''],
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

let activeWcSyncReport = null;
let activeWcPushState = {
  preview: null,
  filterMode: 'all',
  includeNegative: false,
  lastResult: null,
};

function openWcSyncModal() {
  activeWcSyncReport = null;
  activeWcPushState = {
    preview: null,
    filterMode: 'all',
    includeNegative: false,
    lastResult: null,
  };
  document.getElementById('wc-sync-file-label').textContent = 'No file selected.';
  const pushPanel = document.getElementById('wc-push-panel');
  if (pushPanel) {
    pushPanel.classList.add('hidden');
    pushPanel.innerHTML = '';
  }
  document.getElementById('wc-sync-report').innerHTML =
    '<p class="muted">Select a WooCommerce Products Export CSV to preview matched books, stock mismatches, and unmatched items.</p>';
  document.getElementById('btn-wc-sync-apply').classList.add('hidden');
  document.getElementById('wc-sync-modal').classList.remove('hidden');
  loadWcWebhookLogs();
}

function getWcPushFilteredItems() {
  const items = activeWcPushState.preview?.items || [];
  const hasLive = Boolean(activeWcPushState.preview?.live_comparison_available);
  const csvMap = new Map();
  if (activeWcSyncReport?.matched?.length) {
    activeWcSyncReport.matched.forEach((m) => {
      if (m.book_id) csvMap.set(Number(m.book_id), m.wc_stock);
    });
  }
  const hasCsv = csvMap.size > 0;
  const hasComparison = hasLive || hasCsv;

  const enriched = items.map((it) => {
    const wcStock =
      hasLive && it.wc_live_stock !== null && it.wc_live_stock !== undefined
        ? Number(it.wc_live_stock)
        : hasCsv && csvMap.has(Number(it.book_id))
          ? csvMap.get(Number(it.book_id))
          : null;
    const isOutOfSync = hasComparison
      ? wcStock === null || wcStock === undefined || Number(wcStock) !== Number(it.wc_push_qty)
      : Number(it.kk_stock) !== 0;
    return {
      ...it,
      wc_compare_stock: wcStock,
      is_out_of_sync: isOutOfSync,
    };
  });

  const filtered = enriched.filter((it) => {
    if (!activeWcPushState.includeNegative && it.clamped_from_negative) return false;
    if (activeWcPushState.filterMode === 'out_of_sync' && !it.is_out_of_sync) return false;
    return true;
  });

  return { enriched, filtered, hasComparison, hasLive };
}

function renderWcPushPanel() {
  const panel = document.getElementById('wc-push-panel');
  const res = activeWcPushState.preview;
  if (!panel || !res) return;

  const { enriched, filtered, hasComparison, hasLive } = getWcPushFilteredItems();
  const outOfSyncCount = enriched.filter((it) => it.is_out_of_sync).length;
  const negCount = enriched.filter((it) => it.clamped_from_negative).length;

  const statusBadge = res.configured
    ? `<span class="badge badge-stock-ok">WooCommerce REST API Ready (${escapeHtml(res.store_url)})</span>`
    : '<span class="badge badge-overdue">WC_STORE_URL / WC_CONSUMER_KEY / WC_CONSUMER_SECRET Not Configured</span>';
  const fetchErrHtml = res.wc_fetch_error
    ? `<div class="panel-alert-banner panel-alert-warning" style="margin: 8px 0; padding: 8px 12px; font-size: 12.5px;"><strong>Live WC Stock Check Failed:</strong> ${escapeHtml(res.wc_fetch_error)}</div>`
    : '';

  const last = activeWcPushState.lastResult;
  const resultHtml = last
    ? `<div class="panel-alert-banner ${last.failedCount > 0 ? 'panel-alert-warning is-blocked' : ''}" style="margin: 10px 0; ${last.failedCount === 0 ? 'background:#ecfdf5; border:1px solid #a7f3d0; color:#065f46;' : ''}">
        <div style="width:100%;">
          <div style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px;">
            <strong>${last.failedCount > 0 ? 'WooCommerce Push Completed with Errors' : 'WooCommerce Stock Push Completed'}</strong>
            <span class="muted" style="font-size:12px;">${escapeHtml(last.timestamp)}</span>
          </div>
          <div style="margin-top:4px; font-size:13px;">
            Total Requested: <strong>${last.totalAttempted}</strong> &bull;
            Succeeded: <strong>${last.succeededCount}</strong> &bull;
            Failed: <strong>${last.failedCount}</strong>
          </div>
          ${
            last.errors.length
              ? `<ul style="margin:6px 0 0 18px; font-size:12px;">${last.errors
                  .map((e) => `<li>WC #${escapeHtml(e.wc_product_id)}${e.title ? ` (${escapeHtml(e.title)})` : ''}: ${escapeHtml(e.message)}</li>`)
                  .join('')}</ul>`
              : ''
          }
          ${
            last.results?.length
              ? `<details style="margin-top:6px; font-size:12px;">
                  <summary style="cursor:pointer; font-weight:600;">View Per-Item Push Details (${last.results.length})</summary>
                  <ul style="margin:6px 0 0 18px; max-height:130px; overflow:auto;">${last.results
                    .map(
                      (r) =>
                        `<li><strong>WC #${escapeHtml(r.wc_product_id)}</strong> (${escapeHtml(r.title || '')}): <span class="${r.status === 'succeeded' ? 'dash-text-emerald' : 'text-danger'}">${escapeHtml(r.status)}</span> — ${escapeHtml(r.message)}</li>`
                    )
                    .join('')}</ul>
                </details>`
              : ''
          }
        </div>
      </div>`
    : '';

  const rowsHtml = filtered
    .map((it) => {
      const wcCol = hasComparison
        ? `<td class="num-cell">${it.wc_compare_stock !== null && it.wc_compare_stock !== undefined ? it.wc_compare_stock : '—'}</td>`
        : '';
      const syncBadge = hasComparison
        ? it.is_out_of_sync
          ? '<span class="badge badge-due">Out of Sync</span>'
          : '<span class="badge badge-stock-ok">In Sync</span>'
        : it.clamped_from_negative
          ? '<span class="badge badge-overdue">Clamped (0)</span>'
          : '<span class="badge">Ready</span>';
      const typeTag = it.wc_parent_id
        ? `<div class="muted" style="font-size:11px;">Variation (Parent #${it.wc_parent_id})</div>`
        : it.wc_type === 'variable'
          ? '<div class="muted" style="font-size:11px;">Variable Parent (stock on child variations)</div>'
          : '';
      return `
        <tr>
          <td class="num">${it.wc_product_id}</td>
          <td><strong>${escapeHtml(it.title)}</strong>${typeTag}</td>
          <td class="num-cell">${it.kk_stock}${it.clamped_from_negative ? ' <span class="badge badge-overdue">Negative</span>' : ''}</td>
          ${wcCol}
          <td class="num-cell"><strong>${it.wc_push_qty}</strong></td>
          <td>${syncBadge}</td>
        </tr>
      `;
    })
    .join('');

  panel.innerHTML = `
    <div class="card" style="background: var(--surface-subtle); padding: 14px 16px; margin-bottom: 0;">
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; margin-bottom:10px;">
        <div>
          <strong>Kitab Khata &rarr; WooCommerce Stock Push</strong>
          <div style="margin-top:4px;">${statusBadge}</div>
          <div class="muted" style="font-size:12px; margin-top:4px;">Pushes <code>stock_quantity</code> via WooCommerce REST API. Loop-safe: product updates do not trigger <code>order.updated</code> webhooks.</div>
        </div>
        <div style="display:flex; gap:8px;">
          <button type="button" id="btn-wc-push-execute" class="btn btn-primary btn-sm" ${!res.configured || !filtered.length ? 'disabled' : ''}>Push ${filtered.length} Mapped Book(s)</button>
          <button type="button" id="btn-wc-push-close" class="btn btn-ghost btn-sm">Hide</button>
        </div>
      </div>

      ${fetchErrHtml}
      ${resultHtml}

      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; margin-bottom:10px;">
        <div class="pill-group" role="group" aria-label="Filter push books">
          <button type="button" class="filter-pill ${activeWcPushState.filterMode === 'out_of_sync' ? 'active' : ''}" data-wc-push-filter="out_of_sync">
            ${hasComparison ? `Out of Sync Only (${outOfSyncCount})` : `Non-Zero Stock (${outOfSyncCount})`}
          </button>
          <button type="button" class="filter-pill ${activeWcPushState.filterMode === 'all' ? 'active' : ''}" data-wc-push-filter="all">
            All Mapped (${enriched.length})
          </button>
        </div>
        <label style="display:inline-flex; align-items:center; gap:6px; font-size:12.5px; font-weight:600;">
          <input type="checkbox" id="wc-push-include-neg" ${activeWcPushState.includeNegative ? 'checked' : ''} />
          Include negative-stock items (${negCount}, clamped to 0)
        </label>
      </div>

      ${
        filtered.length
          ? `<div class="table-responsive" style="max-height:200px; overflow:auto; background:#fff; border:1px solid var(--border); border-radius:8px;">
              <table class="ledger-table">
                <thead>
                  <tr>
                    <th style="width:75px;">WC ID</th>
                    <th>Book Title</th>
                    <th class="text-right" style="width:105px;">KK Stock</th>
                    ${hasComparison ? `<th class="text-right" style="width:105px;">${hasLive ? 'WC Live' : 'WC CSV'}</th>` : ''}
                    <th class="text-right" style="width:105px;">Push Qty</th>
                    <th style="width:110px;">Status</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>`
          : '<p class="muted" style="margin:0; font-size:12.5px;">No mapped books match the current filter.</p>'
      }
    </div>
  `;
}

async function openWcPushPreview(preserveResult = false) {
  const panel = document.getElementById('wc-push-panel');
  if (!panel) return;
  panel.classList.remove('hidden');
  if (!preserveResult) {
    activeWcPushState.lastResult = null;
  }
  panel.innerHTML = '<p class="muted" style="font-size:13px;">Loading mapped books for WooCommerce push preview...</p>';
  try {
    const res = await apiFetch('/api/books/wc-push', { cache: 'no-store' });
    activeWcPushState.preview = res;
    if (!preserveResult && (res.live_comparison_available || activeWcSyncReport?.matched?.length)) {
      activeWcPushState.filterMode = 'out_of_sync';
    }
    renderWcPushPanel();
  } catch (err) {
    panel.innerHTML = `<p class="text-danger">${escapeHtml(err.message)}</p>`;
  }
}

async function executeWcPush() {
  const btn = document.getElementById('btn-wc-push-execute');
  if (!btn) return;
  const { filtered } = getWcPushFilteredItems();
  if (!filtered.length) {
    showToast('No filtered books selected to push.', 'error');
    return;
  }
  if (!confirm(`Push current Kitab Khata stock quantities to WooCommerce for ${filtered.length} book(s)?`)) {
    return;
  }
  const targetIds = filtered.map((it) => it.book_id);
  btn.disabled = true;
  btn.textContent = `Pushing ${targetIds.length}...`;
  try {
    const res = await apiFetch('/api/books/wc-push', {
      method: 'POST',
      body: JSON.stringify({ book_ids: targetIds }),
    });
    activeWcPushState.lastResult = {
      timestamp: new Date().toLocaleString('en-PK'),
      totalAttempted: targetIds.length,
      succeededCount: Number(res.pushed_count || 0),
      failedCount: Number(res.error_count || 0),
      errors: Array.isArray(res.errors) ? res.errors : [],
      results: Array.isArray(res.results) ? res.results : [],
    };
    if (res.error_count > 0) {
      showToast(
        `Pushed ${res.pushed_count} of ${targetIds.length} product(s); ${res.error_count} failed.`,
        'error'
      );
    } else {
      showToast(`Pushed stock to WooCommerce for ${res.pushed_count} product(s).`, 'success');
    }
    await openWcPushPreview(true);
  } catch (err) {
    activeWcPushState.lastResult = {
      timestamp: new Date().toLocaleString('en-PK'),
      totalAttempted: targetIds.length,
      succeededCount: 0,
      failedCount: targetIds.length,
      errors: [{ wc_product_id: 'Batch', message: err.message }],
    };
    showToast(err.message, 'error');
    renderWcPushPanel();
  }
}

async function loadWcWebhookLogs() {
  const panel = document.getElementById('wc-webhook-logs-panel');
  if (!panel) return;
  panel.innerHTML = '<p class="muted" style="font-size:12.5px; margin:0;">Loading recent webhook deliveries...</p>';
  try {
    const res = await apiFetch('/api/webhooks/wc-logs', { cache: 'no-store' });
    const logs = res.logs || [];
    const secretBadge = res.secret_configured
      ? '<span class="badge badge-stock-ok">WC_WEBHOOK_SECRET: Active</span>'
      : '<span class="badge badge-overdue">WC_WEBHOOK_SECRET: Not Configured</span>';
    const statusHeader = `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px; font-size:12px;">${secretBadge}<span class="muted">${logs.length} recent deliver${logs.length === 1 ? 'y' : 'ies'}</span></div>`;

    if (!logs.length) {
      panel.innerHTML = `${statusHeader}<p class="muted" style="font-size:12.5px; margin:0;">No WooCommerce webhook deliveries recorded yet.</p>`;
      return;
    }

    const rowsHtml = logs
      .map((l) => {
        const actionCls =
          l.action === 'deduct'
            ? 'badge-purchase'
            : l.action === 'restore'
              ? 'badge-stock-ok'
              : l.action === 'rejected'
                ? 'badge-overdue'
                : 'badge';
        const outcomeCls =
          l.outcome === 'applied'
            ? 'badge-stock-ok'
            : l.outcome === 'unmatched' || l.outcome === 'partial' || l.outcome === 'rejected'
              ? 'badge-overdue'
              : 'badge';
        const matchedText = l.matched_items.length
          ? l.matched_items
              .map((m) => `${escapeHtml(m.title)} (×${Number(m.quantity || 0)})`)
              .join(', ')
          : '<span class="muted">None</span>';
        const unmatchedHtml = l.unmatched_items.length
          ? `<div style="margin-top:3px;">${l.unmatched_items
              .map(
                (u) =>
                  `<span class="badge badge-overdue" style="margin-right:4px;">Unmatched WC ID #${u.product_id || '?'}${u.sku ? ` (SKU: ${escapeHtml(u.sku)})` : ''}: ${escapeHtml(u.name || 'Unknown')} (×${Number(u.quantity || 0)})</span>`
              )
              .join('')}</div>`
          : '';
        const metaLine = [
          l.topic ? `Topic: ${l.topic}` : '',
          l.delivery_id ? `Delivery #${l.delivery_id}` : '',
          l.reason || '',
        ]
          .filter(Boolean)
          .join(' • ');
        return `
          <tr>
            <td class="num"><strong>${l.wc_order_id ? `#${l.wc_order_id}` : 'Ping'}</strong></td>
            <td>
              <span class="badge ${actionCls}">${escapeHtml(l.action)}</span>
              <span class="badge ${outcomeCls}" style="margin-left:4px;">${escapeHtml(l.outcome || '')}</span>
            </td>
            <td><span class="badge">${escapeHtml(l.status)}</span></td>
            <td>
              ${matchedText}${unmatchedHtml}
              ${metaLine ? `<div class="muted" style="font-size:11.5px; margin-top:2px;">${escapeHtml(metaLine)}</div>` : ''}
            </td>
            <td class="num" style="white-space:nowrap;">${escapeHtml(l.created_at || '')}</td>
          </tr>
        `;
      })
      .join('');

    panel.innerHTML = `
      ${statusHeader}
      <div class="table-responsive" style="max-height: 185px; overflow: auto; background: #fff; border: 1px solid var(--border); border-radius: 8px;">
        <table class="ledger-table">
          <thead>
            <tr>
              <th style="width:90px;">WC Order</th>
              <th style="width:85px;">Action</th>
              <th style="width:95px;">Status</th>
              <th>Matched &amp; Unmatched Line Items</th>
              <th style="width:145px;">Timestamp</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  } catch (err) {
    panel.innerHTML = `<p class="text-danger" style="font-size:12.5px; margin:0;">${escapeHtml(err.message)}</p>`;
  }
}

async function runWcSyncDryRun(file) {
  const reportEl = document.getElementById('wc-sync-report');
  const applyBtn = document.getElementById('btn-wc-sync-apply');
  document.getElementById('wc-sync-file-label').textContent = file.name;
  reportEl.innerHTML = '<p class="muted">Running read-only dry-run against Kitab Khata catalog...</p>';
  applyBtn.classList.add('hidden');

  try {
    const text = await file.text();
    const parsed = parseCsvText(text);
    if (parsed.length < 2) {
      reportEl.innerHTML = '<p class="text-danger">CSV file is empty or missing product rows.</p>';
      return;
    }

    const header = parsed[0].map((c) => c.trim());
    const hLower = header.map((c) => c.toLowerCase());
    const idxId = header.indexOf('ID');
    const idxName = header.indexOf('Name') >= 0 ? header.indexOf('Name') : hLower.findIndex((h) => h.includes('title') || h.includes('name'));
    const idxGtin = hLower.findIndex((h) => h.includes('isbn') || h.includes('gtin') || h.includes('ean') || h.includes('upc'));
    const idxGlaGtin = header.indexOf('Meta: _wc_gla_gtin');
    const idxStock = header.indexOf('Stock') >= 0 ? header.indexOf('Stock') : hLower.findIndex((h) => h === 'stock' || h.includes('qty'));
    const idxInStock = header.indexOf('In stock?');
    const idxPrice = header.indexOf('Regular price') >= 0 ? header.indexOf('Regular price') : hLower.findIndex((h) => h.includes('price'));

    if (idxName < 0) {
      reportEl.innerHTML = '<p class="text-danger">Could not find a "Name" or "Title" column in this CSV.</p>';
      return;
    }

    const items = [];
    for (let i = 1; i < parsed.length; i++) {
      const r = parsed[i];
      const wcTitle = (r[idxName] || '').trim();
      if (!wcTitle) continue;
      const gtinPrimary = idxGtin >= 0 ? (r[idxGtin] || '').trim() : '';
      const gtinFallback = idxGlaGtin >= 0 ? (r[idxGlaGtin] || '').trim() : '';
      items.push({
        wc_product_id: idxId >= 0 ? (r[idxId] || '').trim() : '',
        isbn_gtin: gtinPrimary || gtinFallback,
        wc_title: wcTitle,
        wc_stock: idxStock >= 0 ? (r[idxStock] ?? '') : '',
        wc_in_stock: idxInStock >= 0 ? (r[idxInStock] ?? '') : '',
        wc_price: idxPrice >= 0 ? (r[idxPrice] ?? '') : '',
      });
    }

    const report = await apiFetch('/api/books/wc-sync', {
      method: 'POST',
      body: JSON.stringify({ mode: 'dry_run', items }),
    });
    activeWcSyncReport = report;
    renderWcSyncReport(report);
  } catch (err) {
    reportEl.innerHTML = `<p class="text-danger">${escapeHtml(err.message)}</p>`;
  }
}

function renderWcSyncReport(report) {
  const reportEl = document.getElementById('wc-sync-report');
  const applyBtn = document.getElementById('btn-wc-sync-apply');
  const { summary, matched = [], unmatched = [] } = report;

  const matchedRowsHtml = matched
    .map((m, i) => {
      const wcStockText = m.wc_stock !== null && m.wc_stock !== undefined ? m.wc_stock : '—';
      const negBadge = m.is_negative_kk_stock
        ? ` <span class="badge badge-overdue">Negative KK (${m.kk_stock})</span>`
        : '';
      const stockBadge = m.stock_differs
        ? `<span class="badge badge-overdue">Mismatch (${m.kk_stock} → ${wcStockText})</span>`
        : m.wc_stock === null
          ? `<span class="badge">No WC Qty</span>`
          : `<span class="badge badge-stock-ok">In Sync (${m.kk_stock})</span>`;
      const defaultChecked = m.stock_differs || m.needs_metadata_link;
      return `
        <tr>
          <td class="center"><input type="checkbox" class="wc-sync-row-cb" data-wc-idx="${i}" ${defaultChecked ? 'checked' : ''} /></td>
          <td class="num">${m.wc_product_id || '—'}</td>
          <td class="num">${escapeHtml(m.isbn_gtin || '—')}</td>
          <td>
            <strong>${escapeHtml(m.book_title)}</strong>
            <div class="muted" style="font-size:11.5px;">WC: ${escapeHtml(m.wc_title)} • Matched by: ${escapeHtml(m.match_by)}</div>
          </td>
          <td class="num-cell">${m.kk_stock}${negBadge}</td>
          <td class="num-cell">${wcStockText}</td>
          <td>${stockBadge}</td>
        </tr>
      `;
    })
    .join('');

  const bookOptionsHtml = state.books
    .slice()
    .sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')))
    .map((b) => `<option value="${b.id}">${escapeHtml(b.title)}${b.wc_product_id ? ` [WC #${b.wc_product_id}]` : ''}</option>`)
    .join('');

  const unmatchedRowsHtml = unmatched
    .map(
      (u, ui) => `
      <tr data-unmatched-row="${ui}">
        <td class="num">${u.wc_product_id || '—'}</td>
        <td class="num">${escapeHtml(u.isbn_gtin || '—')}</td>
        <td>${escapeHtml(u.wc_title)}</td>
        <td class="num-cell">${u.wc_stock !== null && u.wc_stock !== undefined ? u.wc_stock : '—'}</td>
        <td>
          <div style="display:flex; gap:6px; align-items:center;">
            <select class="control control-inline" data-manual-map-select="${ui}" style="min-width:190px;">
              <option value="">Select Kitab Khata book...</option>
              ${bookOptionsHtml}
            </select>
            <button type="button" class="btn btn-secondary btn-sm" data-manual-map-btn="${ui}">Link</button>
          </div>
        </td>
      </tr>
    `
    )
    .join('');

  reportEl.innerHTML = `
    <div class="finance-kpi-grid" style="margin-bottom: 14px;">
      <div class="kpi-card"><div class="metric-label">WC Products</div><div class="kpi-val">${summary.total_wc}</div></div>
      <div class="kpi-card"><div class="metric-label">Matched Books</div><div class="kpi-val">${summary.matched_count}</div></div>
      <div class="kpi-card kpi-highlight"><div class="metric-label">Stock Mismatches</div><div class="kpi-val text-danger">${summary.stock_mismatch_count}</div></div>
      <div class="kpi-card"><div class="metric-label">IDs/ISBNs To Link</div><div class="kpi-val">${summary.metadata_to_link_count}</div></div>
      <div class="kpi-card"><div class="metric-label">Negative KK Stock</div><div class="kpi-val text-danger">${summary.negative_stock_count || 0}</div></div>
      <div class="kpi-card"><div class="metric-label">Unmatched WC Items</div><div class="kpi-val">${summary.unmatched_count}</div></div>
    </div>

    <div class="filter-bar" style="margin-bottom: 10px;">
      <label style="display:inline-flex; align-items:center; gap:6px; font-size:13px; font-weight:600;">
        <input type="checkbox" id="wc-opt-link-meta" checked /> Link WC Product ID &amp; ISBN/GTIN
      </label>
      <label style="display:inline-flex; align-items:center; gap:6px; font-size:13px; font-weight:600;">
        <input type="checkbox" id="wc-opt-sync-stock" checked /> Update Kitab Khata Stock from WooCommerce
      </label>
    </div>

    <h4 style="margin: 8px 0;">Matched Books (${matched.length})</h4>
    <div class="table-responsive" style="max-height: 280px; overflow: auto; margin-bottom: 14px;">
      <table class="ledger-table">
        <thead>
          <tr>
            <th style="width:36px;" class="center">Sync</th>
            <th style="width:70px;">WC ID</th>
            <th style="width:130px;">ISBN / GTIN</th>
            <th>Kitab Khata Book / WooCommerce Title</th>
            <th style="width:80px;" class="text-right">KK Stock</th>
            <th style="width:80px;" class="text-right">WC Stock</th>
            <th style="width:155px;">Status</th>
          </tr>
        </thead>
        <tbody>${matchedRowsHtml || '<tr class="empty-row"><td colspan="7">No matching books found.</td></tr>'}</tbody>
      </table>
    </div>

    ${
      unmatched.length
        ? `<details>
            <summary style="cursor:pointer; font-weight:600; margin-bottom:8px;">Unmatched WooCommerce Items (${unmatched.length})</summary>
            <div class="table-responsive" style="max-height: 220px; overflow: auto;">
              <table class="ledger-table">
                <thead>
                  <tr>
                    <th style="width:70px;">WC ID</th>
                    <th style="width:130px;">ISBN / GTIN</th>
                    <th>WooCommerce Title</th>
                    <th style="width:80px;" class="text-right">WC Stock</th>
                    <th style="width:270px;">Manual Link to Kitab Khata</th>
                  </tr>
                </thead>
                <tbody>${unmatchedRowsHtml}</tbody>
              </table>
            </div>
          </details>`
        : ''
    }
  `;

  applyBtn.classList.toggle('hidden', matched.length === 0);
}

async function applyWcSyncUpdates() {
  if (!activeWcSyncReport || !activeWcSyncReport.matched?.length) return;
  const syncMeta = Boolean(document.getElementById('wc-opt-link-meta')?.checked);
  const syncStock = Boolean(document.getElementById('wc-opt-sync-stock')?.checked);
  if (!syncMeta && !syncStock) {
    showToast('Select at least one sync option (Link ID/ISBN or Update Stock).', 'error');
    return;
  }

  const checkedIdxs = Array.from(document.querySelectorAll('.wc-sync-row-cb:checked')).map((cb) =>
    Number(cb.dataset.wcIdx)
  );
  if (!checkedIdxs.length) {
    showToast('Select at least one matched book row to apply.', 'error');
    return;
  }

  const updates = checkedIdxs.map((idx) => {
    const m = activeWcSyncReport.matched[idx];
    return {
      book_id: m.book_id,
      wc_product_id: m.wc_product_id,
      isbn_gtin: m.isbn_gtin,
      wc_stock: m.wc_stock,
      sync_metadata: syncMeta,
      sync_stock: syncStock,
    };
  });

  const btn = document.getElementById('btn-wc-sync-apply');
  btn.disabled = true;
  btn.textContent = 'Applying...';
  try {
    const res = await apiFetch('/api/books/wc-sync', {
      method: 'POST',
      body: JSON.stringify({ mode: 'apply', updates }),
    });
    document.getElementById('wc-sync-modal').classList.add('hidden');
    await loadBooks();
    showToast(`WooCommerce sync applied to ${res.applied} book(s).`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Apply Selected Updates';
  }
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
              ${state.user?.role === 'admin' ? `<button type="button" class="btn btn-ghost btn-sm" data-summary-open-account="${s.seller_id}" style="padding:2px 8px; font-size:11.5px;">Account</button>` : ''}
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

function getMaxSellerOrderQty(stock) {
  return Math.floor(Math.max(0, Number(stock || 0)) * 0.5);
}

function addBookToPurchaseOrder(book, quantity = 1) {
  if (!isIbnAlArabiBook(book)) {
    return showToast('Only Ibn al-Arabi Foundation books can be ordered.', 'error');
  }

  const maxQty = getMaxSellerOrderQty(book.stock);
  if (maxQty < 1) {
    return showToast(
      `"${book.title}" has stock of ${Number(book.stock || 0)} and cannot be ordered (50% stock limit).`,
      'error'
    );
  }

  const existing = state.orders.draftItems.find((item) => item.book_id === book.id);
  const discount = getIbnAlArabiDiscount();
  const unitPrice = Math.max(0, Math.round(Number(book.retail_price) || 0));
  const addQty = Math.max(1, Math.round(Number(quantity) || 1));

  if (existing) {
    const nextQty = existing.quantity + addQty;
    if (nextQty > maxQty) {
      existing.quantity = maxQty;
      showToast(`Maximum 50% of stock (${maxQty} copies) allowed for "${book.title}".`, 'error');
    } else {
      existing.quantity = nextQty;
    }
    existing.discount_percent = discount;
    existing.discounted_price = calcDiscountPrice(existing.unit_price, discount);
    existing.line_total = existing.discounted_price * existing.quantity;
  } else {
    const qty = Math.min(addQty, maxQty);
    const discountedPrice = calcDiscountPrice(unitPrice, discount);
    state.orders.draftItems.push({
      book_id: book.id,
      title: book.title,
      language: book.language || 'ur',
      stock: Number(book.stock || 0),
      weight_grams: Math.max(0, Math.round(Number(book.weight_grams || 0))),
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

function calculateTieredDeliveryCharges(billableWeightKg, firstKgRate = 290, nextKgRate = 120) {
  const w = Math.max(0, Number(billableWeightKg) || 0);
  if (w <= 0) return 0;
  const first = Math.max(0, Number(firstKgRate) || 0);
  const next = Math.max(0, Number(nextKgRate) || 0);
  if (w <= 1) return Math.round(first);
  return Math.round(first + (w - 1) * next);
}

function getDraftDeliveryMetrics() {
  let totalQty = 0;
  let booksSubtotal = 0;
  let computedWeightGrams = 0;
  for (const r of state.orders.draftItems) {
    totalQty += r.quantity;
    booksSubtotal += r.line_total;
    computedWeightGrams += Math.max(0, Number(r.weight_grams || 0)) * r.quantity;
  }

  const computedWeightKg = Math.round((computedWeightGrams / 1000) * 1000) / 1000;
  const weightInput = document.getElementById('order-total-weight');
  const firstRateInput = document.getElementById('order-rate-first-kg');
  const nextRateInput = document.getElementById('order-rate-next-kg');
  const deliveryInput = document.getElementById('order-delivery-charges');
  const ceilCheck = document.getElementById('order-ceil-weight');

  let totalWeightKg = computedWeightKg;
  if (state.orders.weightManual && weightInput) {
    totalWeightKg = Math.max(0, Number(weightInput.value) || 0);
  } else if (weightInput) {
    weightInput.value = computedWeightKg > 0 ? computedWeightKg.toFixed(2) : '0';
  }

  const useCeil = Boolean(ceilCheck && ceilCheck.checked);
  const billableWeightKg = useCeil ? Math.ceil(totalWeightKg) : totalWeightKg;
  const firstKgRate = firstRateInput && firstRateInput.value !== '' ? Math.max(0, Number(firstRateInput.value) || 0) : 290;
  const nextKgRate = nextRateInput && nextRateInput.value !== '' ? Math.max(0, Number(nextRateInput.value) || 0) : 120;

  let deliveryCharges = calculateTieredDeliveryCharges(billableWeightKg, firstKgRate, nextKgRate);
  if (state.orders.deliveryManual && deliveryInput) {
    deliveryCharges = Math.max(0, Math.round(Number(deliveryInput.value) || 0));
  } else if (deliveryInput) {
    deliveryInput.value = String(deliveryCharges);
  }

  return {
    totalQty,
    booksSubtotal,
    computedWeightKg,
    totalWeightKg,
    billableWeightKg,
    useCeil,
    firstKgRate,
    nextKgRate,
    ratePerKg: nextKgRate,
    deliveryCharges,
    grandTotal: booksSubtotal + deliveryCharges,
  };
}

function updateOrderDraftTotals() {
  const m = getDraftDeliveryMetrics();
  document.getElementById('order-total-qty').textContent = m.totalQty.toLocaleString('en-PK');
  const subEl = document.getElementById('order-books-subtotal');
  if (subEl) subEl.textContent = formatRs(m.booksSubtotal);
  const formulaEl = document.getElementById('order-delivery-formula');
  if (formulaEl) {
    const wtLabel = m.useCeil ? `${m.billableWeightKg} kg (ceil)` : `${m.totalWeightKg.toFixed(2)} kg`;
    if (m.billableWeightKg <= 0) {
      formulaEl.textContent = '0.00 kg';
    } else if (m.billableWeightKg <= 1) {
      formulaEl.textContent = `${wtLabel} (1st kg: Rs ${m.firstKgRate.toLocaleString('en-PK')})`;
    } else {
      const extraLabel = m.useCeil ? String(m.billableWeightKg - 1) : (m.billableWeightKg - 1).toFixed(2);
      formulaEl.textContent = `Rs ${m.firstKgRate.toLocaleString('en-PK')} (1st kg) + ${extraLabel} kg × Rs ${m.nextKgRate.toLocaleString('en-PK')}`;
    }
  }
  const delDispEl = document.getElementById('order-delivery-display');
  if (delDispEl) delDispEl.textContent = formatRs(m.deliveryCharges);
  document.getElementById('order-grand-total').textContent = formatRs(m.grandTotal);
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
      const maxQty = getMaxSellerOrderQty(item.stock);
      const maxAttr = `max="${maxQty}" title="Max 50% of stock (${maxQty} copies)"`;
      const unitKg = Math.max(0, Number(item.weight_grams || 0)) / 1000;
      const lineKg = unitKg * item.quantity;
      const weightHtml =
        unitKg > 0
          ? `<div class="order-weight-sub">${unitKg.toFixed(2)} kg &times; ${item.quantity} = <strong>${lineKg.toFixed(2)} kg</strong></div>`
          : '';
      return `
        <tr data-order-book-id="${item.book_id}">
          <td class="col-num">${idx + 1}</td>
          <td dir="${titleFmt.dir}" class="${titleFmt.cls}">
            <strong>${escapeHtml(item.title)}</strong>
            ${weightHtml}
          </td>
          <td class="num-cell"><span class="badge ${stockCls}">${item.stock}</span></td>
          <td class="text-right">
            <input type="number" class="control control-inline control-num" style="width: 76px;" min="1" ${maxAttr} step="1" data-order-qty="${item.book_id}" value="${item.quantity}" />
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

  const m = getDraftDeliveryMetrics();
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
        total_weight_kg: m.totalWeightKg,
        rate_per_kg: m.ratePerKg,
        delivery_charges: m.deliveryCharges,
        items: state.orders.draftItems.map((item) => ({
          book_id: item.book_id,
          quantity: item.quantity,
        })),
      }),
    });

    state.orders.draftItems = [];
    state.orders.weightManual = false;
    state.orders.deliveryManual = false;
    document.getElementById('order-invoice-no').value = suggestInvoiceNo();
    document.getElementById('order-notes').value = '';
    const firstRateEl = document.getElementById('order-rate-first-kg');
    if (firstRateEl) firstRateEl.value = '290';
    const nextRateEl = document.getElementById('order-rate-next-kg');
    if (nextRateEl) nextRateEl.value = '120';
    const ceilEl = document.getElementById('order-ceil-weight');
    if (ceilEl) ceilEl.checked = false;
    renderOrderDraftTable();
    await Promise.all([loadOrders(), loadSellers()]);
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

function getOrderInvoiceBadge(o) {
  const invStatus = o.invoice_status || o.status || 'Pending';
  let cls = 'badge-status-pending';
  if (invStatus === 'Paid' || invStatus === 'Approved') cls = 'badge-status-approved';
  else if (invStatus === 'Cancelled') cls = 'badge-status-cancelled';
  else if (invStatus === 'Overdue') cls = 'badge-overdue';
  else if (invStatus === 'Partial' || invStatus === 'Sent') cls = 'badge-due';
  return {
    cls,
    label: o.status_detail || invStatus,
  };
}

function renderOrdersTable() {
  const tbody = document.getElementById('orders-tbody');
  if (!tbody) return;
  const isAdmin = state.user?.role === 'admin';

  if (!state.orders.list.length) {
    tbody.innerHTML =
      '<tr class="empty-row"><td colspan="9">No purchase orders found.</td></tr>';
    return;
  }

  tbody.innerHTML = state.orders.list
    .map((o) => {
      const badge = getOrderInvoiceBadge(o);
      const isPending = o.status === 'Pending';
      const isApprovedUnpaid =
        o.status === 'Approved' && Number(o.balance_due ?? o.grand_total) > 0;
      const balanceDue =
        o.status === 'Cancelled' ? 0 : Number(o.balance_due ?? o.grand_total);
      return `
        <tr class="clickable-row" data-open-order="${o.id}">
          <td class="num"><strong>#${o.id}</strong></td>
          <td>
            <strong>${escapeHtml(o.invoice_no)}</strong>
            <div class="muted" style="font-size:11.5px;">${Number(o.total_quantity || 0).toLocaleString('en-PK')} copies (${Number(o.item_count || 0)} titles)</div>
          </td>
          <td class="num">${escapeHtml(o.order_date)}</td>
          <td class="num">${escapeHtml(o.due_date || '—')}</td>
          <td>
            <strong>${escapeHtml(o.seller_name)}</strong>
            ${o.seller_urdu_name ? `<div class="muted font-urdu" dir="rtl" style="font-size:12.5px; line-height:1.7;">${escapeHtml(o.seller_urdu_name)}</div>` : ''}
          </td>
          <td class="num-cell">
            <strong>${formatRs(o.grand_total)}</strong>
            ${
              Number(o.delivery_charges || 0) > 0
                ? `<div class="muted" style="font-size:11px;">Incl. Delivery ${formatRs(o.delivery_charges)} (${Number(o.total_weight_kg || 0).toFixed(2)} kg)</div>`
                : ''
            }
          </td>
          <td class="num-cell ${balanceDue > 0 ? 'text-danger' : ''}"><strong>${formatRs(balanceDue)}</strong></td>
          <td><span class="badge ${badge.cls}">${escapeHtml(badge.label)}</span></td>
          <td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-view-order="${o.id}">View</button>
              ${
                isAdmin && isApprovedUnpaid
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-pay-order="${o.id}" data-pay-seller="${o.seller_id}">Pay</button>`
                  : ''
              }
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
              ${
                isAdmin || o.status !== 'Approved'
                  ? `<button type="button" class="btn btn-danger-outline btn-sm" data-delete-order="${o.id}">Delete</button>`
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
    const duePart = order.due_date ? ` • Due: ${order.due_date}` : '';
    const balPart =
      order.status === 'Approved'
        ? ` • Balance Due: ${formatRs(order.balance_due ?? order.grand_total)}`
        : '';
    document.getElementById('order-modal-subtitle').textContent =
      `${order.seller_name} • ${order.order_date}${duePart} • Status: ${order.status_detail || order.status}${balPart}${order.linked_record_id ? ` (Khata #${order.linked_record_id})` : ''}`;

    let totalQty = 0;
    let booksSubtotal = 0;
    const rowsHtml = items
      .map((item, idx) => {
        const qty = Number(item.quantity) || 0;
        totalQty += qty;
        booksSubtotal += Number(item.line_total) || 0;
        const titleFmt = getTextFormatting(item.title, item.language);
        const unitKg = Math.max(0, Number(item.weight_grams || 0)) / 1000;
        const wText =
          unitKg > 0
            ? `<div class="muted" style="font-size:11.5px;">${unitKg.toFixed(2)} kg &times; ${qty} = ${(unitKg * qty).toFixed(2)} kg</div>`
            : '';
        return `
          <tr>
            <td class="col-num">${idx + 1}</td>
            <td dir="${titleFmt.dir}" class="${titleFmt.cls}"><strong>${escapeHtml(item.title)}</strong>${wText}</td>
            <td class="num-cell">${item.quantity}</td>
            <td class="num-cell">${formatRs(item.unit_price)}</td>
            <td class="num-cell">${item.discount_percent}%</td>
            <td class="num-cell">${formatRs(item.discounted_price)}</td>
            <td class="num-cell"><strong>${formatRs(item.line_total)}</strong></td>
          </tr>
        `;
      })
      .join('');

    const orderWeightKg = Number(order.total_weight_kg || 0);
    const orderRateKg = Number(order.rate_per_kg || 0);
    const orderDelivery = Math.round(Number(order.delivery_charges || 0));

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
            <tr>
              <td colspan="2" class="text-right muted">Books Subtotal</td>
              <td class="num-cell"><strong>${totalQty.toLocaleString('en-PK')}</strong></td>
              <td colspan="3"></td>
              <td class="num-cell"><strong>${formatRs(booksSubtotal)}</strong></td>
            </tr>
            ${
              orderDelivery > 0 || orderWeightKg > 0
                ? `<tr>
                    <td colspan="6" class="text-right muted">Delivery Charges (${orderWeightKg.toFixed(2)} kg)</td>
                    <td class="num-cell"><strong>${formatRs(orderDelivery)}</strong></td>
                  </tr>`
                : ''
            }
            <tr class="total-row">
              <td colspan="6" class="text-right"><strong>Grand Total</strong></td>
              <td class="num-cell grand-total-cell"><strong>${formatRs(order.grand_total)}</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>
    `;

    document.getElementById('btn-modal-cancel-order').classList.toggle('hidden', !isPending);
    document
      .getElementById('btn-modal-delete-order')
      .classList.toggle('hidden', !(isAdmin || order.status !== 'Approved'));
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
    await Promise.all([loadOrders(), loadBooks(), loadSellers()]);
    if (state.activeView === 'account' && state.account.selectedSellerId) {
      await loadSellerPanel(state.account.selectedSellerId);
    }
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

async function deletePurchaseOrder(orderId, orderObj = null) {
  const known = orderObj || state.orders.list.find((o) => Number(o.id) === Number(orderId));
  const msg =
    known?.status === 'Approved'
      ? `Permanently delete Purchase Order #${orderId}? Its linked Seller Khata entry will also be deleted and book stock restored.`
      : `Permanently delete Purchase Order #${orderId}?`;
  if (!confirm(msg)) return;

  try {
    await apiFetch(`/api/orders?id=${orderId}`, { method: 'DELETE' });
    document.getElementById('order-modal').classList.add('hidden');
    state.orders.activeDetail = null;
    await Promise.all([loadOrders(), loadBooks(), loadSellers()]);
    if (state.activeView === 'account' && state.account.selectedSellerId) {
      await loadSellerPanel(state.account.selectedSellerId);
    }
    showToast(`Purchase Order #${orderId} deleted.`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// -------------------- View 5: Seller Financial Panel & Statement --------------------
async function loadAccountView() {
  const isAdmin = state.user?.role === 'admin';
  document.getElementById('admin-customers-card').classList.toggle('hidden', !isAdmin);

  if (isAdmin) {
    try {
      await loadSellers();
    } catch (err) {
      showToast(err.message, 'error');
    }
    renderCustomersDirectory();
    if (!state.sellers.length) {
      document.getElementById('seller-financial-panel').classList.add('hidden');
      return;
    }
    const validId = state.sellers.some(
      (s) => Number(s.id) === Number(state.account.selectedSellerId)
    );
    if (!validId) {
      state.account.selectedSellerId = state.sellers[0].id;
    }
    const sel = document.getElementById('account-seller-select');
    if (sel) sel.value = String(state.account.selectedSellerId);
    await loadSellerPanel(state.account.selectedSellerId);
  } else {
    state.account.selectedSellerId = state.user.seller_id;
    await loadSellerPanel(state.user.seller_id);
  }
}

function renderCustomersDirectory() {
  const tbody = document.getElementById('customers-directory-tbody');
  if (!tbody) return;
  if (!state.sellers.length) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="7">No sellers found.</td></tr>';
    return;
  }

  tbody.innerHTML = state.sellers
    .map((s) => {
      const bal = Number(s.balance_due || 0);
      const credits = Number(s.unused_credits || 0);
      const urFmt = getTextFormatting(s.urdu_name, 'ur');
      const isSelected = Number(state.account.selectedSellerId) === Number(s.id);
      return `
        <tr class="clickable-row${isSelected ? ' row-selected' : ''}" data-select-seller-panel="${s.id}">
          <td>
            <strong>${escapeHtml(s.name)}</strong>
            ${s.over_credit_limit ? '<span class="badge badge-overdue" style="margin-left:6px;">Over Limit</span>' : ''}
            ${s.urdu_name ? `<div class="muted ${urFmt.cls}" dir="${urFmt.dir}" style="font-size:12px;">${escapeHtml(s.urdu_name)}</div>` : ''}
          </td>
          <td>${escapeHtml(s.city || '—')}</td>
          <td>${escapeHtml(s.email || '—')}</td>
          <td class="num">${escapeHtml(s.phone || '—')}</td>
          <td class="num-cell ${bal > 0 ? 'text-danger' : ''}"><strong>${formatRs(bal)}</strong></td>
          <td class="num-cell">${formatRs(credits)}</td>
          <td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-select-seller-panel="${s.id}">Open Panel</button>
              <button type="button" class="btn btn-primary btn-sm" data-quick-pay="${s.id}">+ Payment</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

function renderSellerDashboardSkeleton() {
  document.getElementById('panel-overview-kpis').innerHTML = Array.from({ length: 5 })
    .map(
      () => `
      <div class="kpi-card">
        <span class="skeleton-block" style="width: 65%; height: 11px; margin-bottom: 10px;"></span>
        <span class="skeleton-block" style="width: 80%; height: 22px;"></span>
      </div>`
    )
    .join('');

  const utilEl = document.getElementById('panel-credit-utilization');
  if (utilEl) {
    utilEl.innerHTML = `
      <div class="credit-util-top">
        <span class="skeleton-block" style="width: 220px; height: 14px;"></span>
        <span class="skeleton-block" style="width: 150px; height: 14px;"></span>
      </div>
      <span class="skeleton-block" style="width: 100%; height: 10px; border-radius: 999px;"></span>
    `;
  }

  document.getElementById('panel-overview-details').innerHTML = Array.from({ length: 6 })
    .map(
      () => `
      <dt><span class="skeleton-block" style="width: 80px; height: 12px;"></span></dt>
      <dd><span class="skeleton-block" style="width: 130px; height: 12px;"></span></dd>`
    )
    .join('');

  const listSkeleton = Array.from({ length: 3 })
    .map(
      () => `
      <div class="dash-row-item">
        <div class="dash-row-main">
          <span class="skeleton-block" style="width: 70%; height: 14px; margin-bottom: 6px;"></span>
          <span class="skeleton-block" style="width: 45%; height: 11px;"></span>
        </div>
        <span class="skeleton-block" style="width: 68px; height: 15px;"></span>
      </div>`
    )
    .join('');

  const poEl = document.getElementById('panel-po-summary');
  if (poEl) poEl.innerHTML = listSkeleton;
  const booksEl = document.getElementById('panel-top-books');
  if (booksEl) booksEl.innerHTML = listSkeleton;

  const tbody = document.getElementById('panel-unified-tbody');
  if (tbody) {
    tbody.innerHTML = Array.from({ length: 4 })
      .map(
        () => `
        <tr>
          <td><span class="skeleton-block" style="width: 78px; height: 13px;"></span></td>
          <td><span class="skeleton-block" style="width: 190px; height: 13px;"></span></td>
          <td><span class="skeleton-block" style="width: 84px; height: 18px; border-radius: 999px;"></span></td>
          <td class="num-cell"><span class="skeleton-block" style="width: 36px; height: 13px; margin-left: auto;"></span></td>
          <td class="num-cell"><span class="skeleton-block" style="width: 72px; height: 13px; margin-left: auto;"></span></td>
          <td class="num-cell"><span class="skeleton-block" style="width: 72px; height: 13px; margin-left: auto;"></span></td>
          <td class="num-cell"><span class="skeleton-block" style="width: 84px; height: 13px; margin-left: auto;"></span></td>
          <td class="text-right"><span class="skeleton-block" style="width: 62px; height: 24px; margin-left: auto;"></span></td>
        </tr>`
      )
      .join('');
  }
}

async function loadSellerPanel(sellerId) {
  const isAdmin = state.user?.role === 'admin';
  const resolvedId = isAdmin ? Number(sellerId) : Number(state.user?.seller_id || sellerId);
  if (isAdmin && !resolvedId && !window.KITAB_USE_MOCK_SELLER) return;
  if (resolvedId) state.account.selectedSellerId = resolvedId;

  const from = document.getElementById('stmt-from-date').value;
  const to = document.getElementById('stmt-to-date').value;
  const errBanner = document.getElementById('panel-error-banner');
  const errMsg = document.getElementById('panel-error-message');
  const blockedBanner = document.getElementById('panel-po-blocked-banner');

  if (errBanner) errBanner.classList.add('hidden');
  if (blockedBanner) blockedBanner.classList.add('hidden');
  document.getElementById('btn-edit-panel-seller').classList.toggle('hidden', !isAdmin);
  document.getElementById('btn-open-payment-modal').classList.toggle('hidden', !isAdmin);
  document.getElementById('seller-financial-panel').classList.remove('hidden');

  renderSellerDashboardSkeleton();

  try {
    const data = window.KitabSellerData
      ? await window.KitabSellerData.fetchDashboard({
          sellerId: resolvedId,
          from,
          to,
          isAdmin,
          apiFetch,
        })
      : await apiFetch(
          isAdmin
            ? `/api/statement?${new URLSearchParams({ seller_id: String(resolvedId), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`
            : `/api/seller/dashboard?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`
        );

    state.account.data = data;
    const { seller, summary } = data;

    const baseName = seller.name || 'Seller Account';
    document.getElementById('panel-seller-name').textContent = seller.urdu_name
      ? `${baseName} —`
      : baseName;
    document.getElementById('panel-seller-urdu').textContent = seller.urdu_name || '';

    const contactParts = [seller.city, seller.phone, seller.email].filter(Boolean);
    document.getElementById('panel-seller-contact').textContent =
      contactParts.join(' • ') || 'No contact details recorded.';

    const balEl = document.getElementById('panel-balance-due');
    balEl.textContent = formatRs(summary.all_time_balance_due);
    balEl.classList.toggle('over-limit', Boolean(summary.over_credit_limit));

    const creditBadge = document.getElementById('panel-credit-badge');
    if (summary.over_credit_limit) {
      creditBadge.textContent = `Balance exceeds Rs ${Number(summary.credit_limit || 50000).toLocaleString('en-US')} limit`;
      creditBadge.className = 'badge badge-overdue';
      creditBadge.classList.remove('hidden');
    } else if (summary.unused_credits > 0) {
      creditBadge.textContent = `Unused Credit: ${formatRs(summary.unused_credits)}`;
      creditBadge.className = 'badge badge-stock-ok';
      creditBadge.classList.remove('hidden');
    } else {
      creditBadge.classList.add('hidden');
    }

    const newPoBtn = document.getElementById('btn-panel-new-po');
    const isPoBlocked = Boolean(!isAdmin && summary.over_credit_limit && summary.enforce_credit_limit);
    newPoBtn.disabled = isPoBlocked;
    newPoBtn.title = isPoBlocked
      ? `Purchase orders blocked: balance exceeds ${formatRs(summary.credit_limit)} credit limit`
      : '';

    if (blockedBanner) {
      if (summary.over_credit_limit && summary.enforce_credit_limit) {
        const excess = Math.max(0, Number(summary.all_time_balance_due || 0) - Number(summary.credit_limit || 0));
        blockedBanner.className = 'panel-alert-banner panel-alert-warning is-blocked';
        blockedBanner.innerHTML = `<div><strong>Purchase Orders Restricted:</strong> Balance Due (${formatRs(summary.all_time_balance_due)}) exceeds the ${formatRs(summary.credit_limit)} credit limit by ${formatRs(excess)}. New purchase orders are blocked until outstanding dues are cleared.</div>`;
        blockedBanner.classList.remove('hidden');
      } else if (summary.over_credit_limit) {
        const excess = Math.max(0, Number(summary.all_time_balance_due || 0) - Number(summary.credit_limit || 0));
        blockedBanner.className = 'panel-alert-banner panel-alert-warning';
        blockedBanner.innerHTML = `<div><strong>Credit Limit Warning:</strong> Balance Due (${formatRs(summary.all_time_balance_due)}) exceeds your ${formatRs(summary.credit_limit)} credit limit by ${formatRs(excess)}.</div>`;
        blockedBanner.classList.remove('hidden');
      } else {
        blockedBanner.classList.add('hidden');
      }
    }

    renderAccountOverview(data);
    populateSellerMonthFilter(data);
    renderUnifiedStatement(data);

    if (isAdmin) renderCustomersDirectory();
  } catch (err) {
    state.account.data = null;
    if (errBanner && errMsg) {
      errMsg.innerHTML = `<strong>Failed to load Seller Dashboard:</strong> ${escapeHtml(err.message || 'Network or server error.')}`;
      errBanner.classList.remove('hidden');
    }
    const tbody = document.getElementById('panel-unified-tbody');
    if (tbody) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="8">Unable to load statement rows. Click <strong>Retry</strong> above.</td></tr>`;
    }
    showToast(err.message, 'error');
  }
}

function formatShortMonthLabel(monthLabel, fallbackDate) {
  const raw = String(monthLabel || '').trim();
  const m = /^([A-Za-z]+)\s+(\d{4})$/.exec(raw);
  if (m) {
    return `${m[1].slice(0, 3)} ${m[2]}`;
  }
  if (raw) return raw;
  const d = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(fallbackDate || '').trim());
  if (d) {
    const dt = new Date(Number(d[1]), Number(d[2]) - 1, 1);
    return dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  }
  return '';
}

function getRowMonthLabel(row) {
  if (!row || row.ref_kind === 'opening') return '';
  const raw = String(row.month_label || '').trim();
  const m = /^([A-Za-z]+)\s+(\d{4})$/.exec(raw);
  if (m) {
    const parsed = new Date(`${m[1]} 1, ${m[2]}`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }
    return raw;
  }
  if (raw) return raw;
  const d = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(row.date || '').trim());
  if (d) {
    const dt = new Date(Number(d[1]), Number(d[2]) - 1, 1);
    return dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  return '';
}

function renderAccountOverview(data) {
  const { seller, summary, invoices = [], top_books = [] } = data;

  document.getElementById('panel-overview-kpis').innerHTML = `
    <div class="kpi-card">
      <div class="metric-label">Opening Balance</div>
      <div class="kpi-val">${formatRs(summary.opening_balance)}</div>
    </div>
    <div class="kpi-card">
      <div class="metric-label">Invoiced Amount</div>
      <div class="kpi-val">${formatRs(summary.invoiced_amount)}</div>
    </div>
    <div class="kpi-card">
      <div class="metric-label">Payments &amp; Credits</div>
      <div class="kpi-val">${formatRs(summary.amount_received)}</div>
    </div>
    <div class="kpi-card kpi-highlight">
      <div class="metric-label">Balance Due</div>
      <div class="kpi-val ${summary.all_time_balance_due > 0 ? 'text-danger' : ''}">${formatRs(summary.all_time_balance_due)}</div>
    </div>
    <div class="kpi-card">
      <div class="metric-label">Credit Limit</div>
      <div class="kpi-val">${formatRs(summary.credit_limit)}</div>
    </div>
  `;

  // Credit Utilization Progress Bar
  const utilEl = document.getElementById('panel-credit-utilization');
  if (utilEl) {
    const limit = Math.max(0, Number(summary.credit_limit || 0));
    const balDue = Number(summary.all_time_balance_due || 0);
    const used = Math.max(0, balDue);
    const rawPct = limit > 0 ? Math.round((used / limit) * 100) : used > 0 ? 100 : 0;
    const barWidth = Math.min(100, Math.max(0, rawPct));
    const isOver = Boolean(summary.over_credit_limit);
    const fillCls = isOver ? 'is-over' : rawPct >= 75 ? 'is-warn' : '';
    const statusText = isOver
      ? `Exceeds limit by ${formatRs(used - limit)}${summary.enforce_credit_limit ? ' • POs Blocked' : ' • Warning Active'}`
      : limit > 0
        ? `${formatRs(Math.max(0, limit - used))} credit available`
        : 'No credit limit set';

    utilEl.innerHTML = `
      <div class="credit-util-top">
        <div>
          <span class="credit-util-label">Credit Limit Utilization</span>
          <strong class="num ${isOver ? 'text-danger' : ''}" style="margin-left: 8px;">${rawPct}%</strong>
          <span class="muted" style="margin-left: 6px;">(${formatRs(used)} of ${formatRs(limit)})</span>
        </div>
        <div class="${isOver ? 'text-danger' : 'muted'}" style="font-weight: ${isOver ? '600' : '500'};">
          ${escapeHtml(statusText)}
        </div>
      </div>
      <div class="credit-util-track" role="progressbar" aria-valuenow="${barWidth}" aria-valuemin="0" aria-valuemax="100">
        <div class="credit-util-fill ${fillCls}" style="width: ${barWidth}%;"></div>
      </div>
    `;
  }

  // Column 1: Account Details & Terms
  document.getElementById('panel-overview-details').innerHTML = `
    <dt>Seller</dt><dd><strong>${escapeHtml(seller.name)}</strong></dd>
    <dt>City</dt><dd>${escapeHtml(seller.city || '—')}</dd>
    <dt>Phone</dt><dd>${escapeHtml(seller.phone || '—')}</dd>
    <dt>Email</dt><dd>${escapeHtml(seller.email || '—')}</dd>
    <dt>Address</dt><dd>${escapeHtml(seller.address || '—')}</dd>
    <dt>Default Discount</dt><dd>${Number(seller.default_discount || 0)}%</dd>
    <dt>Unused Credits</dt><dd>${formatRs(summary.unused_credits)}</dd>
    <dt>PO Restriction</dt><dd>${summary.enforce_credit_limit ? `Blocked above ${formatRs(summary.credit_limit)}` : 'Warning only (not blocked)'}</dd>
  `;

  // Column 2: Purchase Orders Summary (latest 5)
  const poSummaryEl = document.getElementById('panel-po-summary');
  if (poSummaryEl) {
    const latestPos = invoices.slice(0, 5);
    if (!latestPos.length) {
      poSummaryEl.innerHTML = '<p class="muted">No purchase orders recorded for this seller yet.</p>';
    } else {
      poSummaryEl.innerHTML = latestPos
        .map((inv) => {
          let badgeLabel = 'Pending';
          let badgeCls = 'badge-status-pending';
          if (inv.status === 'Cancelled') {
            badgeLabel = 'Cancelled';
            badgeCls = 'badge-status-cancelled';
          } else if (
            inv.status === 'Pending' &&
            summary.over_credit_limit &&
            summary.enforce_credit_limit
          ) {
            badgeLabel = 'Blocked';
            badgeCls = 'badge-overdue';
          } else if (inv.status === 'Approved') {
            const rem = Number(inv.balance_due ?? inv.grand_total);
            if (inv.invoice_status === 'Paid' || rem <= 0 || inv.linked_record_id) {
              badgeLabel = inv.invoice_status === 'Paid' || rem <= 0 ? 'Fulfilled' : 'Approved';
              badgeCls = 'badge-status-approved';
            } else {
              const b = getOrderInvoiceBadge(inv);
              badgeLabel = b.label || 'Approved';
              badgeCls = b.cls;
            }
          }
          return `
            <div class="dash-row-item is-clickable" data-panel-open-order="${inv.id}" role="button" tabindex="0">
              <div class="dash-row-main">
                <div class="dash-row-title">
                  <span class="num">${escapeHtml(inv.invoice_no || `PO #${inv.id}`)}</span>
                  <span class="badge ${badgeCls}">${escapeHtml(badgeLabel)}</span>
                </div>
                <div class="dash-row-sub">${escapeHtml(inv.order_date || '—')} • ${Number(inv.total_quantity || 0).toLocaleString('en-PK')} copies</div>
              </div>
              <div class="dash-row-right">
                <strong class="num">${formatRs(inv.grand_total)}</strong>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  // Column 3: Top Exchanged & Purchased Books (top 5)
  const topBooksEl = document.getElementById('panel-top-books');
  if (topBooksEl) {
    if (!top_books.length) {
      topBooksEl.innerHTML = '<p class="muted">No book exchange or purchase activity yet.</p>';
    } else {
      topBooksEl.innerHTML = top_books
        .slice(0, 5)
        .map((b) => {
          const fmt = getTextFormatting(b.title, b.language);
          return `
            <div class="dash-row-item">
              <div class="dash-row-main">
                <div class="dash-row-title">
                  <span class="${fmt.cls}" dir="${fmt.dir}">${escapeHtml(b.title)}</span>
                </div>
                <div class="dash-row-sub">${escapeHtml(b.publisher || 'Catalog')} • <strong>${Number(b.total_copies || 0).toLocaleString('en-PK')}</strong> copies</div>
              </div>
              <div class="dash-row-right">
                <strong class="num">${formatRs(b.net_value)}</strong>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }
}

function buildUnifiedStatementRows(data) {
  if (!data) return [];
  const baseRows = (data.statement_rows || []).map((r) => ({ ...r }));
  const { invoices = [], summary = {} } = data;
  const from = String(summary.from_date || '').trim();
  const to = String(summary.to_date || '').trim();

  // Include Pending POs in the unified view without altering financial running balance
  const pendingOrders = invoices.filter((inv) => {
    if (inv.status !== 'Pending') return false;
    const d = String(inv.order_date || '');
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  });

  if (!pendingOrders.length) return baseRows;

  const combined = [...baseRows];
  pendingOrders.forEach((inv) => {
    const isBlocked = Boolean(summary.over_credit_limit && summary.enforce_credit_limit);
    let insertIdx = combined.length;
    for (let i = combined.length - 1; i >= 0; i--) {
      if (combined[i].ref_kind === 'opening' || String(combined[i].date || '') <= String(inv.order_date || '')) {
        insertIdx = i + 1;
        break;
      }
    }
    const prevBal = insertIdx > 0 ? Number(combined[insertIdx - 1].balance || 0) : 0;
    combined.splice(insertIdx, 0, {
      date: inv.order_date,
      ref_kind: 'order',
      ref_id: inv.id,
      transaction_type: isBlocked ? 'PO (Blocked)' : 'PO (Pending)',
      reference_label: `PO #${inv.invoice_no}`,
      month_label: '',
      copies: Number(inv.total_quantity || 0),
      details: `${isBlocked ? 'Blocked by credit limit' : 'Awaiting approval'} — Est. ${formatRs(inv.grand_total)}`,
      debit: 0,
      credit: 0,
      balance: prevBal,
      is_pending_po: true,
      is_blocked_po: isBlocked,
    });
  });

  return combined;
}

function populateSellerMonthFilter(data) {
  const select = document.getElementById('panel-tx-month-filter');
  if (!select) return;

  const rows = buildUnifiedStatementRows(data);
  const monthMap = new Map();
  rows.forEach((r) => {
    if (r.ref_kind === 'opening') return;
    const label = getRowMonthLabel(r);
    if (!label) return;
    const sortKey = String(r.date || '');
    if (!monthMap.has(label) || sortKey > monthMap.get(label)) {
      monthMap.set(label, sortKey);
    }
  });

  const sortedMonths = Array.from(monthMap.entries())
    .sort((a, b) => b[1].localeCompare(a[1]))
    .map(([label]) => label);

  if (state.account.txMonth && !sortedMonths.includes(state.account.txMonth)) {
    state.account.txMonth = '';
  }

  select.innerHTML =
    '<option value="">All Time</option>' +
    sortedMonths
      .map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`)
      .join('');
  select.value = state.account.txMonth || '';
}

function getFilteredStatementRows(data) {
  const allRows = buildUnifiedStatementRows(data);
  const filter = state.account.txFilter || 'all';
  const month = state.account.txMonth || '';

  return allRows.filter((r) => {
    if (r.ref_kind === 'opening') {
      return filter === 'all' && !month;
    }
    if (month && getRowMonthLabel(r) !== month) {
      return false;
    }
    if (filter === 'ledgers') return r.ref_kind === 'record';
    if (filter === 'orders') return r.ref_kind === 'order';
    if (filter === 'payments') {
      return r.ref_kind === 'payment' || (r.ref_kind === 'record' && Number(r.credit) > 0);
    }
    return true;
  });
}

function getUnifiedRowDisplayMeta(row) {
  if (row.ref_kind === 'opening') {
    return {
      refTitle: 'Opening Balance',
      subText: row.details || 'Brought forward balance',
      badgeLabel: 'Opening',
      badgeCls: '',
      rowAttr: '',
    };
  }
  if (row.ref_kind === 'order') {
    const badgeLabel = row.is_blocked_po
      ? 'PO • Blocked'
      : row.is_pending_po
        ? 'PO • Pending'
        : 'Purchase Order';
    const badgeCls = row.is_blocked_po
      ? 'badge-overdue'
      : row.is_pending_po
        ? 'badge-status-pending'
        : 'badge-status-approved';
    return {
      refTitle: row.reference_label || `PO #${row.ref_id}`,
      subText: row.details || '',
      badgeLabel,
      badgeCls,
      rowAttr: `data-stmt-open-order="${row.ref_id}"`,
    };
  }
  if (row.ref_kind === 'record') {
    const shortM = formatShortMonthLabel(row.month_label, row.date);
    const refTitle = shortM ? `Khata - ${shortM} #${row.ref_id}` : row.reference_label || `Khata #${row.ref_id}`;
    const rawType = Number(row.debit) > 0 ? 'Sale' : 'Purchase';
    const displayType = formatRecordTypeForRole(rawType);
    const badgeCls = displayType === 'Sale' ? 'badge-sale' : 'badge-purchase';
    return {
      refTitle,
      subText: row.details || '',
      badgeLabel: `${displayType} Ledger`,
      badgeCls,
      rowAttr: `data-stmt-open-record="${row.ref_id}"`,
    };
  }
  if (row.ref_kind === 'payment') {
    return {
      refTitle: row.reference_label || `Payment #${row.ref_id}`,
      subText: row.details || 'Payment received',
      badgeLabel: 'Payment',
      badgeCls: 'badge-stock-ok',
      rowAttr: `data-stmt-open-payment="${row.ref_id}"`,
    };
  }
  return {
    refTitle: row.reference_label || row.transaction_type || 'Transaction',
    subText: row.details || '',
    badgeLabel: row.transaction_type || 'Entry',
    badgeCls: '',
    rowAttr: '',
  };
}

function renderUnifiedStatement(data) {
  const tbody = document.getElementById('panel-unified-tbody');
  if (!tbody) return;
  if (!data) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="8">Select a seller to view statement.</td></tr>';
    return;
  }

  const isAdmin = state.user?.role === 'admin';
  const rows = getFilteredStatementRows(data);

  if (!rows.length) {
    const filterLabels = {
      all: 'transactions',
      ledgers: 'Monthly Ledgers',
      orders: 'Purchase Orders',
      payments: 'Payments & Credits',
    };
    const label = filterLabels[state.account.txFilter || 'all'] || 'transactions';
    const hasActiveFilter = Boolean(
      (state.account.txFilter && state.account.txFilter !== 'all') ||
        state.account.txMonth ||
        document.getElementById('stmt-from-date')?.value ||
        document.getElementById('stmt-to-date')?.value
    );
    tbody.innerHTML = `<tr class="empty-row"><td colspan="8">No ${escapeHtml(label)} found for the selected period.${
      hasActiveFilter
        ? ' <button type="button" class="btn btn-ghost btn-sm" data-stmt-inline-reset="1" style="margin-left:8px;">Reset Filters</button>'
        : ''
    }</td></tr>`;
    return;
  }

  tbody.innerHTML = rows
    .map((r) => {
      const meta = getUnifiedRowDisplayMeta(r);
      const copiesText = Number(r.copies) > 0 ? Number(r.copies).toLocaleString('en-US') : '—';
      const debitText = Number(r.debit) > 0 ? formatRs(r.debit) : '—';
      const creditText = Number(r.credit) > 0 ? formatRs(r.credit) : '—';
      const bal = Number(r.balance || 0);
      const clickableCls = meta.rowAttr ? 'clickable-row' : '';

      let actionHtml = '<span class="muted">—</span>';
      if (r.ref_kind === 'record') {
        actionHtml = `<button type="button" class="btn btn-secondary btn-sm" data-stmt-open-record="${r.ref_id}">Preview</button>`;
      } else if (r.ref_kind === 'order') {
        actionHtml = `<button type="button" class="btn btn-secondary btn-sm" data-stmt-open-order="${r.ref_id}">Preview</button>`;
      } else if (r.ref_kind === 'payment') {
        actionHtml = `<div class="row-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-stmt-open-payment="${r.ref_id}">Preview</button>
          ${isAdmin ? `<button type="button" class="btn btn-danger-outline btn-sm" data-delete-payment="${r.ref_id}">Delete</button>` : ''}
        </div>`;
      }

      return `
        <tr class="${clickableCls}" ${meta.rowAttr}>
          <td class="num">${escapeHtml(r.date || '—')}</td>
          <td>
            <strong>${escapeHtml(meta.refTitle)}</strong>
            ${meta.subText ? `<div class="muted" style="font-size: 12px;">${escapeHtml(meta.subText)}</div>` : ''}
          </td>
          <td><span class="badge ${meta.badgeCls}">${escapeHtml(meta.badgeLabel)}</span></td>
          <td class="num-cell">${copiesText}</td>
          <td class="num-cell">${debitText}</td>
          <td class="num-cell">${creditText}</td>
          <td class="num-cell ${bal > 0 ? 'text-danger' : ''}"><strong>${formatRs(bal)}</strong></td>
          <td class="text-right">${actionHtml}</td>
        </tr>
      `;
    })
    .join('');
}

function exportStatementCsv() {
  if (!state.account.data) {
    showToast('Load a seller statement first.', 'error');
    return;
  }
  const { seller, summary } = state.account.data;
  const rows = getFilteredStatementRows(state.account.data);
  if (!rows.length) {
    showToast('No statement rows to export.', 'error');
    return;
  }

  const periodDesc = state.account.txMonth || (summary.from_date || summary.to_date ? `${summary.from_date || 'Start'} to ${summary.to_date || 'Present'}` : 'All Time');
  const lines = [
    ['Seller', seller.name || '', 'City', seller.city || '', 'Period', periodDesc, 'Balance Due (Rs)', summary.all_time_balance_due],
    [],
    ['Date', 'Reference / Title', 'Type', 'Details', 'Copies', 'Debit (Rs)', 'Credit (Rs)', 'Running Balance (Rs)'],
  ];

  let totalCopies = 0;
  let totalDebit = 0;
  let totalCredit = 0;

  rows.forEach((r) => {
    const meta = getUnifiedRowDisplayMeta(r);
    const copies = Number(r.copies || 0);
    const debit = Number(r.debit || 0);
    const credit = Number(r.credit || 0);
    if (r.ref_kind !== 'opening') {
      totalCopies += copies;
      totalDebit += debit;
      totalCredit += credit;
    }
    lines.push([
      r.date || '',
      meta.refTitle,
      meta.badgeLabel,
      r.details || '',
      copies || '',
      debit || '',
      credit || '',
      Number(r.balance || 0),
    ]);
  });

  const endingBal = rows.length ? Number(rows[rows.length - 1].balance || 0) : Number(summary.balance_due || 0);
  lines.push(['', 'TOTAL (Excl. Opening)', '', '', totalCopies, totalDebit, totalCredit, endingBal]);

  const csvContent = '\uFEFF' + lines.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeSeller = (seller.name || 'seller').replace(/[^a-z0-9]+/gi, '_');
  const safePeriod = periodDesc.replace(/[^a-z0-9]+/gi, '_');
  a.href = url;
  a.download = `${safeSeller}_Statement_${safePeriod}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function prepareStatementPrintDom(data) {
  const container = document.getElementById('print-invoice');
  if (!container || !data) return false;

  const { seller, summary } = data;
  const statementRows = getFilteredStatementRows(data).filter((r) => !r.is_pending_po);
  const rangeLabel = state.account.txMonth
    ? state.account.txMonth
    : summary.from_date && summary.to_date
      ? `${summary.from_date} to ${summary.to_date}`
      : summary.from_date
        ? `From ${summary.from_date}`
        : summary.to_date
          ? `Up to ${summary.to_date}`
          : 'All Time';

  let totalCopies = 0;
  let totalDebits = 0;
  let totalCredits = 0;

  const rowsHtml = statementRows
    .map((r) => {
      const meta = getUnifiedRowDisplayMeta(r);
      if (r.ref_kind !== 'opening') {
        totalCopies += Number(r.copies || 0);
        totalDebits += Number(r.debit || 0);
        totalCredits += Number(r.credit || 0);
      }
      const copiesText = Number(r.copies) > 0 ? Number(r.copies).toLocaleString('en-US') : '—';
      const debitText = Number(r.debit) > 0 ? formatRs(r.debit) : '—';
      const creditText = Number(r.credit) > 0 ? formatRs(r.credit) : '—';
      return `
        <tr>
          <td>${escapeHtml(r.date || '—')}</td>
          <td>
            <strong>${escapeHtml(meta.refTitle)}</strong>
            ${r.details ? `<div style="font-size:8.5pt; color:#444;">${escapeHtml(r.details)}</div>` : ''}
          </td>
          <td>${escapeHtml(meta.badgeLabel)}</td>
          <td class="num">${copiesText}</td>
          <td class="num">${debitText}</td>
          <td class="num">${creditText}</td>
          <td class="num"><strong>${formatRs(r.balance)}</strong></td>
        </tr>
      `;
    })
    .join('');

  const closingBalance = statementRows.length
    ? Number(statementRows[statementRows.length - 1].balance || 0)
    : Number(summary.balance_due || 0);

  container.innerHTML = `
    <div class="inv-header">
      <div>
        <h1 class="inv-seller-en">${escapeHtml(seller.name || 'Seller Account')}</h1>
        ${seller.urdu_name ? `<p class="inv-seller-ur" dir="rtl">${escapeHtml(seller.urdu_name)}</p>` : ''}
        <div style="font-size:10pt; margin-top:4px;">
          ${[seller.address, seller.city, seller.phone, seller.email].filter(Boolean).map(escapeHtml).join(' • ')}
        </div>
      </div>
      <div class="inv-meta">
        <div class="inv-type-badge">STATEMENT OF ACCOUNTS</div>
        <div><strong>Kitab Khata</strong> — Ibn al-Arabi Foundation</div>
        <div>Period: <strong>${escapeHtml(rangeLabel)}</strong></div>
        <div>Printed: ${escapeHtml(todayISO())}</div>
      </div>
    </div>

    <div class="stmt-print-top">
      <div style="font-size:9.5pt; line-height:1.6;">
        <div><strong>Default Discount:</strong> ${Number(seller.default_discount || 0)}%</div>
        <div><strong>Credit Limit:</strong> ${formatRs(summary.credit_limit)}</div>
        ${summary.unused_credits > 0 ? `<div><strong>Unused Credits:</strong> ${formatRs(summary.unused_credits)}</div>` : ''}
      </div>
      <div class="stmt-print-summary">
        <div class="stmt-print-summary-head">Account Summary</div>
        <div class="stmt-print-summary-row"><span>Opening Balance</span><span>${formatRs(summary.opening_balance)}</span></div>
        <div class="stmt-print-summary-row"><span>Invoiced Amount</span><span>${formatRs(summary.invoiced_amount)}</span></div>
        <div class="stmt-print-summary-row"><span>Payments &amp; Credits</span><span>${formatRs(summary.amount_received)}</span></div>
        <div class="stmt-print-summary-row is-total"><span>Balance Due</span><span>${formatRs(summary.balance_due)}</span></div>
      </div>
    </div>

    <table class="inv-table">
      <thead>
        <tr>
          <th style="width: 82px;">Date</th>
          <th>Reference / Title</th>
          <th style="width: 96px;">Type</th>
          <th class="num" style="width: 56px;">Copies</th>
          <th class="num" style="width: 92px;">Debit (Rs)</th>
          <th class="num" style="width: 92px;">Credit (Rs)</th>
          <th class="num" style="width: 105px;">Running Balance (Rs)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="7" class="center">No transactions in this period.</td></tr>'}
      </tbody>
      <tfoot>
        <tr class="inv-total-row">
          <td colspan="3" class="num">Period Totals &amp; Closing Balance</td>
          <td class="num">${totalCopies.toLocaleString('en-US')}</td>
          <td class="num">${formatRs(totalDebits)}</td>
          <td class="num">${formatRs(totalCredits)}</td>
          <td class="num">${formatRs(closingBalance)}</td>
        </tr>
      </tfoot>
    </table>

    <div class="inv-signatures">
      <div class="inv-sig-box">Seller Signature</div>
      <div class="inv-sig-box">Authorized Signature — Kitab Khata</div>
    </div>
  `;
  return true;
}

function printStatement() {
  if (!state.account.data) {
    showToast('Load a seller statement first.', 'error');
    return;
  }
  if (prepareStatementPrintDom(state.account.data)) {
    window.print();
  }
}

let activePreviewPayment = null;

async function openPaymentPreviewModal(paymentId) {
  try {
    const res = window.KitabSellerData
      ? await window.KitabSellerData.fetchPaymentDetail(paymentId, apiFetch)
      : await apiFetch(`/api/payments?id=${encodeURIComponent(paymentId)}`);
    const payment = res.payment;
    if (!payment) throw new Error('Payment details not found.');
    activePreviewPayment = payment;

    const receiptLabel = payment.receipt_no ? `Receipt #${payment.receipt_no}` : `Payment #${payment.id}`;
    document.getElementById('payment-preview-title').textContent = receiptLabel;
    document.getElementById('payment-preview-subtitle').textContent =
      `${payment.seller_name || ''} • ${payment.payment_date || ''}`;

    document.getElementById('payment-preview-body').innerHTML = `
      <dl class="detail-list" style="margin-bottom: 14px;">
        <dt>Reference</dt><dd><strong>${escapeHtml(receiptLabel)}</strong></dd>
        <dt>Seller</dt><dd>${escapeHtml(payment.seller_name || '—')}</dd>
        <dt>Payment Date</dt><dd class="num">${escapeHtml(payment.payment_date || '—')}</dd>
        <dt>Method</dt><dd>${escapeHtml(payment.payment_method || 'Cash')}</dd>
        <dt>Applied Invoice</dt><dd>${escapeHtml(payment.order_invoice_no || 'General Account (On Account)')}</dd>
        <dt>Notes</dt><dd>${escapeHtml(payment.notes || '—')}</dd>
        <dt>Amount Credited</dt><dd class="num"><strong style="font-size: 16px; color: #059669;">${formatRs(payment.amount)}</strong></dd>
      </dl>
    `;

    document.getElementById('payment-preview-modal').classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function printPaymentReceipt(payment) {
  if (!payment) return;
  const container = document.getElementById('print-invoice');
  const receiptLabel = payment.receipt_no ? `Receipt #${payment.receipt_no}` : `Payment #${payment.id}`;
  container.innerHTML = `
    <div class="inv-header">
      <div>
        <h1 class="inv-seller-en">${escapeHtml(payment.seller_name || 'Seller Account')}</h1>
        ${payment.seller_urdu_name ? `<p class="inv-seller-ur" dir="rtl">${escapeHtml(payment.seller_urdu_name)}</p>` : ''}
      </div>
      <div class="inv-meta">
        <div class="inv-type-badge">PAYMENT RECEIPT</div>
        <div><strong>${escapeHtml(receiptLabel)}</strong></div>
        <div>Date: ${escapeHtml(payment.payment_date || '—')}</div>
      </div>
    </div>
    <table class="inv-table">
      <thead>
        <tr>
          <th>Receipt / Reference</th>
          <th>Payment Method</th>
          <th>Applied Invoice</th>
          <th>Notes</th>
          <th class="num">Amount Credited (Rs)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong>${escapeHtml(receiptLabel)}</strong></td>
          <td>${escapeHtml(payment.payment_method || 'Cash')}</td>
          <td>${escapeHtml(payment.order_invoice_no || 'General Account')}</td>
          <td>${escapeHtml(payment.notes || '—')}</td>
          <td class="num"><strong>${formatRs(payment.amount)}</strong></td>
        </tr>
      </tbody>
    </table>
    <div class="inv-signatures">
      <div class="inv-sig-box">Depositor Signature</div>
      <div class="inv-sig-box">Received By — Kitab Khata</div>
    </div>
  `;
  window.print();
}

async function openPaymentModal(sellerId, preselectOrderId = '') {
  const targetSellerId = Number(sellerId || state.account.selectedSellerId);
  if (!targetSellerId) {
    showToast('Select a seller first.', 'error');
    return;
  }
  const seller = state.sellers.find((s) => Number(s.id) === targetSellerId);
  document.getElementById('payment-modal-title').textContent = seller
    ? `Record Payment — ${seller.name}`
    : 'Record Payment Received';
  document.getElementById('payment-seller-id').value = String(targetSellerId);
  document.getElementById('payment-date').value = todayISO();
  document.getElementById('payment-amount').value = '';
  document.getElementById('payment-method').value = 'Cash';
  document.getElementById('payment-receipt-no').value = '';
  document.getElementById('payment-notes').value = '';

  const orderSelect = document.getElementById('payment-order-id');
  orderSelect.innerHTML = '<option value="">General Account Payment (On Account)</option>';

  try {
    const res = await apiFetch(`/api/orders?seller_id=${targetSellerId}&status=Approved`);
    const unpaid = (res.orders || []).filter((o) => Number(o.balance_due ?? o.grand_total) > 0);
    unpaid.forEach((o) => {
      const rem = Number(o.balance_due ?? o.grand_total);
      const opt = document.createElement('option');
      opt.value = String(o.id);
      opt.dataset.balanceDue = String(rem);
      opt.textContent = `${o.invoice_no} (Due: ${formatRs(rem)})`;
      orderSelect.appendChild(opt);
    });
    if (preselectOrderId) {
      orderSelect.value = String(preselectOrderId);
      const chosen = unpaid.find((o) => String(o.id) === String(preselectOrderId));
      if (chosen) {
        document.getElementById('payment-amount').value = String(
          Number(chosen.balance_due ?? chosen.grand_total)
        );
      }
    }
  } catch {
    // Keep general payment option if orders fail to load
  }

  document.getElementById('payment-modal').classList.remove('hidden');
  document.getElementById('payment-amount').focus();
}

function printPurchaseOrder(orderData) {
  if (!orderData.items || !orderData.items.length) {
    showToast('Add at least one book to print the purchase order.', 'error');
    return;
  }

  let totalQty = 0;
  let booksSubtotal = 0;
  const rowsHtml = orderData.items
    .map((item, i) => {
      const qty = Number(item.quantity) || 0;
      totalQty += qty;
      booksSubtotal += Number(item.line_total) || 0;
      const titleFmt = getTextFormatting(item.title, item.language);
      const unitKg = Math.max(0, Number(item.weight_grams || 0)) / 1000;
      const wSub =
        unitKg > 0
          ? `<div style="font-size:8.5pt; color:#555;">${unitKg.toFixed(2)} kg &times; ${qty} = ${(unitKg * qty).toFixed(2)} kg</div>`
          : '';
      return `
        <tr>
          <td class="center">${i + 1}</td>
          <td dir="${titleFmt.dir}" class="${titleFmt.cls}">${escapeHtml(item.title)}${wSub}</td>
          <td class="num">${qty}</td>
          <td class="num">${formatRs(item.unit_price)}</td>
          <td class="num">${item.discount_percent}%</td>
          <td class="num">${formatRs(item.discounted_price)}</td>
          <td class="num"><strong>${formatRs(item.line_total)}</strong></td>
        </tr>
      `;
    })
    .join('');

  const totalWeightKg = Number(orderData.total_weight_kg || 0);
  const ratePerKg = Number(orderData.rate_per_kg || 0);
  const deliveryCharges = Math.round(Number(orderData.delivery_charges || 0));
  const grandTotal = booksSubtotal + deliveryCharges;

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
        <tr>
          <td colspan="2" style="text-align: right;">Books Subtotal</td>
          <td class="num">${totalQty}</td>
          <td colspan="3"></td>
          <td class="num">${formatRs(booksSubtotal)}</td>
        </tr>
        ${
          deliveryCharges > 0 || totalWeightKg > 0
            ? `<tr>
                <td colspan="6" style="text-align: right;">Delivery Charges (${totalWeightKg.toFixed(2)} kg)</td>
                <td class="num">${formatRs(deliveryCharges)}</td>
              </tr>`
            : ''
        }
        <tr class="inv-total-row">
          <td colspan="6" style="text-align: right;">GRAND TOTAL</td>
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
      email: document.getElementById('seller-email').value.trim(),
      address: document.getElementById('seller-address').value.trim(),
      opening_balance: Number(document.getElementById('seller-opening-balance').value) || 0,
      credit_limit: Number(document.getElementById('seller-credit-limit').value) || 50000,
      enforce_credit_limit: document.getElementById('seller-enforce-limit').checked,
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
      if (state.activeView === 'account') {
        if (res.seller?.id) state.account.selectedSellerId = res.seller.id;
        await loadAccountView();
      }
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
    const panelBtn = e.target.closest('[data-open-seller-panel]');
    if (panelBtn) {
      document.getElementById('manage-sellers-modal').classList.add('hidden');
      state.account.selectedSellerId = Number(panelBtn.dataset.openSellerPanel);
      switchView('account');
      return;
    }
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
    const wcIdRaw = document.getElementById('new-book-wc-id').value.trim();
    const payload = {
      title: newBookTitle.value.trim(),
      publisher,
      language: document.getElementById('new-book-language').value,
      retail_price: Number(document.getElementById('new-book-price').value),
      stock: Number(document.getElementById('new-book-stock').value) || 0,
      weight_kg: Math.max(0, Number(document.getElementById('new-book-weight').value) || 0),
      isbn_gtin: document.getElementById('new-book-isbn').value.trim(),
      wc_product_id: wcIdRaw ? Number(wcIdRaw) : null,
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

  // Catalog: CSV import, WooCommerce Sync & filters
  document.getElementById('btn-wc-sync').addEventListener('click', openWcSyncModal);
  document.getElementById('btn-pull-wc-orders')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-pull-wc-orders');
    if (!btn) return;
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = 'Pulling...';
    try {
      const res = await apiFetch('/api/webhooks/wc-pull', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      showToast(
        `Checked ${res.fetched} recent WC order(s): ${res.applied} synced, ${res.duplicates} already processed, ${res.ignored} skipped.`,
        'success'
      );
      await Promise.all([loadWcWebhookLogs(), loadBooks()]);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });
  document.getElementById('btn-wc-push-preview')?.addEventListener('click', () => openWcPushPreview(false));
  document.getElementById('wc-push-panel')?.addEventListener('click', (e) => {
    const filterBtn = e.target.closest('[data-wc-push-filter]');
    if (filterBtn) {
      activeWcPushState.filterMode = filterBtn.dataset.wcPushFilter || 'all';
      renderWcPushPanel();
      return;
    }
    if (e.target.closest('#btn-wc-push-execute')) executeWcPush();
    if (e.target.closest('#btn-wc-push-close')) {
      document.getElementById('wc-push-panel').classList.add('hidden');
    }
  });
  document.getElementById('wc-push-panel')?.addEventListener('change', (e) => {
    if (e.target.id === 'wc-push-include-neg') {
      activeWcPushState.includeNegative = Boolean(e.target.checked);
      renderWcPushPanel();
    }
  });
  document.getElementById('wc-sync-report')?.addEventListener('click', async (e) => {
    const mapBtn = e.target.closest('[data-manual-map-btn]');
    if (!mapBtn || !activeWcSyncReport) return;
    const ui = Number(mapBtn.dataset.manualMapBtn);
    const sel = document.querySelector(`[data-manual-map-select="${ui}"]`);
    const bookId = Number(sel?.value || 0);
    if (!bookId) return showToast('Select a Kitab Khata book first.', 'error');
    const item = activeWcSyncReport.unmatched?.[ui];
    if (!item) return;

    mapBtn.disabled = true;
    try {
      await apiFetch('/api/books/wc-sync', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'apply',
          updates: [
            {
              book_id: bookId,
              wc_product_id: item.wc_product_id,
              isbn_gtin: item.isbn_gtin,
              wc_stock: item.wc_stock,
              sync_metadata: true,
              sync_stock: false,
            },
          ],
        }),
      });
      await loadBooks();
      showToast(`Linked WC #${item.wc_product_id || 'item'} to Kitab Khata book.`, 'success');
      mapBtn.textContent = 'Linked';
    } catch (err) {
      showToast(err.message, 'error');
      mapBtn.disabled = false;
    }
  });
  document.getElementById('btn-refresh-wc-logs')?.addEventListener('click', loadWcWebhookLogs);
  document.getElementById('btn-copy-wc-webhook-url')?.addEventListener('click', async () => {
    const urlText = document.getElementById('wc-webhook-url-text')?.textContent?.trim() || '';
    if (!urlText) return;
    try {
      await navigator.clipboard.writeText(urlText);
      showToast('Webhook URL copied to clipboard.', 'success');
    } catch {
      showToast('Copy failed — please copy the URL manually.', 'error');
    }
  });
  document.getElementById('wc-sync-file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file) await runWcSyncDryRun(file);
    e.target.value = '';
  });
  document.getElementById('btn-wc-sync-apply').addEventListener('click', applyWcSyncUpdates);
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
  document.getElementById('catalog-mapping-filter')?.addEventListener('change', renderCatalogTable);
  document.getElementById('catalog-sort').addEventListener('change', (e) => {
    const val = String(e.target.value || '');
    if (!val) {
      state.catalog.sortBy = '';
      state.catalog.sortDir = 'asc';
    } else {
      const [key, dir] = val.split(':');
      state.catalog.sortBy = key;
      state.catalog.sortDir = dir === 'desc' ? 'desc' : 'asc';
    }
    renderCatalogTable();
  });
  document.querySelector('#catalog-table thead')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.th-sort-btn[data-sort-key]');
    if (!btn) return;
    const key = btn.dataset.sortKey;
    if (state.catalog.sortBy === key) {
      state.catalog.sortDir = state.catalog.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      state.catalog.sortBy = key;
      state.catalog.sortDir = ['stock', 'khata_copies', 'retail_price'].includes(key) ? 'desc' : 'asc';
    }
    renderCatalogTable();
  });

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
      const rawWcId = tr.querySelector('[data-edit-field="wc_product_id"]').value.trim();
      const payload = {
        id,
        title: tr.querySelector('[data-edit-field="title"]').value.trim(),
        publisher,
        isbn_gtin: tr.querySelector('[data-edit-field="isbn_gtin"]').value.trim(),
        wc_product_id: rawWcId ? Number(rawWcId) : null,
        language: tr.querySelector('[data-edit-field="language"]').value,
        stock: Number(tr.querySelector('[data-edit-field="stock"]').value) || 0,
        weight_kg: Math.max(0, Number(tr.querySelector('[data-edit-field="weight_kg"]').value) || 0),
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
    const openAccBtn = e.target.closest('[data-summary-open-account]');
    if (openAccBtn) {
      e.stopPropagation();
      state.account.selectedSellerId = Number(openAccBtn.dataset.summaryOpenAccount);
      switchView('account');
      return;
    }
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
      await Promise.all([loadLedgers(), loadBooks(), loadSellers()]);
      if (state.activeView === 'account' && state.account.selectedSellerId) {
        await loadSellerPanel(state.account.selectedSellerId);
      }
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
    state.orders.weightManual = false;
    state.orders.deliveryManual = false;
    const firstRateEl = document.getElementById('order-rate-first-kg');
    if (firstRateEl) firstRateEl.value = '290';
    const nextRateEl = document.getElementById('order-rate-next-kg');
    if (nextRateEl) nextRateEl.value = '120';
    const ceilEl = document.getElementById('order-ceil-weight');
    if (ceilEl) ceilEl.checked = false;
    renderOrderDraftTable();
  });
  document.getElementById('order-total-weight')?.addEventListener('input', () => {
    state.orders.weightManual = true;
    updateOrderDraftTotals();
  });
  document.getElementById('btn-order-weight-auto')?.addEventListener('click', () => {
    state.orders.weightManual = false;
    updateOrderDraftTotals();
  });
  document.getElementById('order-rate-first-kg')?.addEventListener('input', () => {
    state.orders.deliveryManual = false;
    updateOrderDraftTotals();
  });
  document.getElementById('order-rate-next-kg')?.addEventListener('input', () => {
    state.orders.deliveryManual = false;
    updateOrderDraftTotals();
  });
  document.getElementById('order-ceil-weight')?.addEventListener('change', () => {
    state.orders.deliveryManual = false;
    updateOrderDraftTotals();
  });
  document.getElementById('order-delivery-charges')?.addEventListener('input', () => {
    state.orders.deliveryManual = true;
    updateOrderDraftTotals();
  });
  document.getElementById('btn-order-delivery-auto')?.addEventListener('click', () => {
    state.orders.deliveryManual = false;
    updateOrderDraftTotals();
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
    let qty = Math.max(1, Math.round(Number(e.target.value) || 1));
    const maxQty = getMaxSellerOrderQty(item.stock);
    if (maxQty >= 1 && qty > maxQty) {
      qty = maxQty;
      e.target.value = String(qty);
      showToast(`Maximum 50% of stock (${maxQty} copies) allowed for "${item.title}".`, 'error');
    }
    item.quantity = qty;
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
    const m = getDraftDeliveryMetrics();
    printPurchaseOrder({
      seller_name: seller ? seller.name : state.user?.seller_name || 'Seller',
      seller_urdu_name: seller ? seller.urdu_name : state.user?.seller_urdu_name || '',
      invoice_no: document.getElementById('order-invoice-no').value.trim() || 'DRAFT',
      order_date: document.getElementById('order-date').value || todayISO(),
      notes: document.getElementById('order-notes').value.trim(),
      total_weight_kg: m.totalWeightKg,
      rate_per_kg: m.ratePerKg,
      delivery_charges: m.deliveryCharges,
      items: state.orders.draftItems,
    });
  });

  document.getElementById('orders-seller-filter').addEventListener('change', loadOrders);
  document.getElementById('orders-status-filter').addEventListener('change', loadOrders);

  document.getElementById('orders-tbody').addEventListener('click', (e) => {
    const payBtn = e.target.closest('[data-pay-order]');
    if (payBtn) {
      e.stopPropagation();
      openPaymentModal(Number(payBtn.dataset.paySeller), Number(payBtn.dataset.payOrder));
      return;
    }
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
    const delBtn = e.target.closest('[data-delete-order]');
    if (delBtn) {
      e.stopPropagation();
      deletePurchaseOrder(Number(delBtn.dataset.deleteOrder));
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

  // Seller Financial Panel & Statement events
  document.getElementById('account-seller-select').addEventListener('change', (e) => {
    if (e.target.value) loadSellerPanel(Number(e.target.value));
  });
  document.getElementById('btn-account-new-seller').addEventListener('click', () => openSellerModal());
  document.getElementById('customers-directory-tbody').addEventListener('click', (e) => {
    const payBtn = e.target.closest('[data-quick-pay]');
    if (payBtn) {
      e.stopPropagation();
      openPaymentModal(Number(payBtn.dataset.quickPay));
      return;
    }
    const row = e.target.closest('[data-select-seller-panel]');
    if (row) {
      const id = Number(row.dataset.selectSellerPanel);
      document.getElementById('account-seller-select').value = String(id);
      loadSellerPanel(id);
    }
  });
  document.getElementById('btn-edit-panel-seller').addEventListener('click', () => {
    const seller = state.sellers.find(
      (s) => Number(s.id) === Number(state.account.selectedSellerId)
    );
    if (seller) {
      openSellerModal(seller);
      setTimeout(() => document.getElementById('seller-credit-limit')?.focus(), 50);
    }
  });
  document.getElementById('btn-open-payment-modal').addEventListener('click', () =>
    openPaymentModal(state.account.selectedSellerId)
  );
  document.getElementById('btn-hero-print-statement').addEventListener('click', printStatement);
  document.getElementById('btn-panel-new-po').addEventListener('click', () => {
    if (state.user?.role === 'admin' && state.account.selectedSellerId) {
      document.getElementById('order-seller').value = String(state.account.selectedSellerId);
    }
    switchView('orders');
  });
  document.getElementById('btn-panel-view-all-pos').addEventListener('click', () => {
    if (state.user?.role === 'admin' && state.account.selectedSellerId) {
      const filterEl = document.getElementById('orders-seller-filter');
      if (filterEl) filterEl.value = String(state.account.selectedSellerId);
    }
    switchView('orders');
  });
  document.getElementById('panel-po-summary').addEventListener('click', (e) => {
    const row = e.target.closest('[data-panel-open-order]');
    if (row) openOrderDetailModal(Number(row.dataset.panelOpenOrder));
  });
  document.getElementById('panel-tx-filter-pills').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-tx-filter]');
    if (!pill) return;
    state.account.txFilter = pill.dataset.txFilter || 'all';
    document.querySelectorAll('#panel-tx-filter-pills .filter-pill').forEach((btn) => {
      btn.classList.toggle('active', btn === pill);
    });
    renderUnifiedStatement(state.account.data);
  });
  document.getElementById('panel-tx-month-filter').addEventListener('change', (e) => {
    state.account.txMonth = e.target.value || '';
    renderUnifiedStatement(state.account.data);
  });
  document.getElementById('btn-panel-retry')?.addEventListener('click', () => {
    loadSellerPanel(state.account.selectedSellerId);
  });
  document.getElementById('btn-modal-print-payment')?.addEventListener('click', () => {
    printPaymentReceipt(activePreviewPayment);
  });
  window.addEventListener('beforeprint', () => {
    const anyModalOpen = document.querySelector('.modal-backdrop:not(.hidden)');
    if (state.activeView === 'account' && !anyModalOpen && state.account.data) {
      prepareStatementPrintDom(state.account.data);
    }
  });
  document.getElementById('panel-unified-tbody').addEventListener('click', async (e) => {
    const inlineResetBtn = e.target.closest('[data-stmt-inline-reset]');
    if (inlineResetBtn) {
      document.getElementById('btn-stmt-all-time').click();
      return;
    }
    const delPayBtn = e.target.closest('[data-delete-payment]');
    if (delPayBtn) {
      e.stopPropagation();
      const id = Number(delPayBtn.dataset.deletePayment);
      if (!confirm(`Delete Payment #${id}?`)) return;
      try {
        await apiFetch(`/api/payments?id=${id}`, { method: 'DELETE' });
        await Promise.all([loadSellers(), loadOrders(), loadSellerPanel(state.account.selectedSellerId)]);
        showToast('Payment deleted.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }
    const payEl = e.target.closest('[data-stmt-open-payment]');
    if (payEl) {
      openPaymentPreviewModal(Number(payEl.dataset.stmtOpenPayment));
      return;
    }
    const recEl = e.target.closest('[data-stmt-open-record]');
    if (recEl) {
      openRecordDetailModal(Number(recEl.dataset.stmtOpenRecord));
      return;
    }
    const ordEl = e.target.closest('[data-stmt-open-order]');
    if (ordEl) {
      openOrderDetailModal(Number(ordEl.dataset.stmtOpenOrder));
    }
  });
  document.getElementById('btn-stmt-all-time').addEventListener('click', () => {
    document.getElementById('stmt-from-date').value = '';
    document.getElementById('stmt-to-date').value = '';
    state.account.txFilter = 'all';
    state.account.txMonth = '';
    document.querySelectorAll('#panel-tx-filter-pills .filter-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.txFilter === 'all');
    });
    loadSellerPanel(state.account.selectedSellerId);
  });
  document.getElementById('btn-apply-stmt-dates').addEventListener('click', () =>
    loadSellerPanel(state.account.selectedSellerId)
  );
  document.getElementById('btn-print-statement').addEventListener('click', printStatement);
  document.getElementById('btn-export-statement-csv').addEventListener('click', exportStatementCsv);

  document.getElementById('payment-order-id').addEventListener('change', (e) => {
    const opt = e.target.selectedOptions[0];
    if (opt && opt.dataset.balanceDue && !document.getElementById('payment-amount').value) {
      document.getElementById('payment-amount').value = opt.dataset.balanceDue;
    }
  });
  document.getElementById('payment-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sellerId = Number(document.getElementById('payment-seller-id').value);
    const orderIdVal = document.getElementById('payment-order-id').value;
    const payload = {
      seller_id: sellerId,
      order_id: orderIdVal ? Number(orderIdVal) : null,
      payment_date: document.getElementById('payment-date').value || todayISO(),
      amount: Number(document.getElementById('payment-amount').value),
      payment_method: document.getElementById('payment-method').value,
      receipt_no: document.getElementById('payment-receipt-no').value.trim(),
      notes: document.getElementById('payment-notes').value.trim(),
    };
    try {
      await apiFetch('/api/payments', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      document.getElementById('payment-modal').classList.add('hidden');
      await Promise.all([loadSellers(), loadOrders()]);
      if (state.activeView === 'account' && state.account.selectedSellerId) {
        await loadSellerPanel(state.account.selectedSellerId);
      }
      showToast('Payment recorded.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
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
  document.getElementById('btn-modal-delete-order').addEventListener('click', () => {
    if (state.orders.activeDetail) {
      deletePurchaseOrder(state.orders.activeDetail.order.id, state.orders.activeDetail.order);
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

  const mobileMenuBtn = document.getElementById('btn-mobile-menu');
  if (mobileMenuBtn) {
    mobileMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const controls = document.getElementById('topbar-controls');
      setMobileMenuOpen(!controls?.classList.contains('is-open'));
    });
  }
  document.addEventListener('click', (e) => {
    const controls = document.getElementById('topbar-controls');
    if (controls?.classList.contains('is-open') && !e.target.closest('.topbar')) {
      setMobileMenuOpen(false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setMobileMenuOpen(false);
  });

  document.getElementById('view-manual')?.addEventListener('click', (e) => {
    const gotoBtn = e.target.closest('[data-manual-goto]');
    if (gotoBtn) switchView(gotoBtn.dataset.manualGoto);
  });

  // Executive Dashboard actions
  document.getElementById('dash-period-filter')?.addEventListener('change', (e) => {
    state.dashboard.period = e.target.value;
    renderDashboard();
  });
  document.getElementById('btn-dash-new-record')?.addEventListener('click', () => {
    switchView('builder');
  });
  document.getElementById('btn-dash-add-seller')?.addEventListener('click', () => {
    openSellerModal();
  });
  document.getElementById('view-dashboard')?.addEventListener('click', async (e) => {
    const gotoBtn = e.target.closest('[data-dash-goto]');
    if (gotoBtn) {
      switchView(gotoBtn.dataset.dashGoto);
      return;
    }

    const openAccBtn = e.target.closest('[data-dash-open-account]');
    if (openAccBtn) {
      state.account.selectedSellerId = Number(openAccBtn.dataset.dashOpenAccount);
      switchView('account');
      return;
    }

    const ledgerBtn = e.target.closest('[data-dash-view-ledger]');
    if (ledgerBtn) {
      const sellerId = ledgerBtn.dataset.dashViewLedger;
      document.getElementById('ledger-seller-filter').value = sellerId;
      switchView('ledgers');
      return;
    }

    const settleBtn = e.target.closest('[data-dash-settle-seller]');
    if (settleBtn) {
      const sellerId = settleBtn.dataset.dashSettleSeller;
      switchView('builder');
      document.getElementById('builder-seller').value = sellerId;
      updateSellerMetaHint();
      return;
    }

    const openOrderEl = e.target.closest('[data-dash-open-order]');
    if (openOrderEl) {
      openOrderDetailModal(Number(openOrderEl.dataset.dashOpenOrder));
      return;
    }

    const orderBookBtn = e.target.closest('[data-dash-order-book]');
    if (orderBookBtn) {
      const book = state.books.find((b) => b.id === Number(orderBookBtn.dataset.dashOrderBook));
      if (book) {
        addBookToPurchaseOrder(book);
        switchView('orders');
      }
      return;
    }

    const printRecBtn = e.target.closest('[data-dash-print-record]');
    if (printRecBtn) {
      try {
        const detail = await apiFetch(`/api/records?id=${printRecBtn.dataset.dashPrintRecord}`);
        printInvoice(buildInvoiceDataFromDetail(detail));
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const csvRecBtn = e.target.closest('[data-dash-csv-record]');
    if (csvRecBtn) {
      try {
        const detail = await apiFetch(`/api/records?id=${csvRecBtn.dataset.dashCsvRecord}`);
        exportRecordCsv(buildInvoiceDataFromDetail(detail));
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  document.getElementById('btn-logout').addEventListener('click', () => {
    setMobileMenuOpen(false);
    handleLogout();
  });

  document.getElementById('btn-change-password').addEventListener('click', () => {
    setMobileMenuOpen(false);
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