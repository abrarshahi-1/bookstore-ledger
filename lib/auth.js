const SESSION_COOKIE_NAME = 'kl_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const PBKDF2_ITERATIONS = 100000;

let authSchemaReady = false;
let bookStockSchemaReady = false;
let purchaseOrderSchemaReady = false;
let sellerFinanceSchemaReady = false;

export async function ensureSellerFinanceSchema(db) {
  if (sellerFinanceSchemaReady) return;
  await ensurePurchaseOrderSchema(db);

  const [sellerInfo, poInfo] = await Promise.all([
    db.prepare(`PRAGMA table_info(sellers)`).all(),
    db.prepare(`PRAGMA table_info(purchase_orders)`).all(),
  ]);

  const sellerCols = new Set((sellerInfo.results || []).map((c) => c.name));
  const alterStmts = [];
  if (!sellerCols.has('email')) {
    alterStmts.push(db.prepare(`ALTER TABLE sellers ADD COLUMN email TEXT NOT NULL DEFAULT ''`));
  }
  if (!sellerCols.has('address')) {
    alterStmts.push(db.prepare(`ALTER TABLE sellers ADD COLUMN address TEXT NOT NULL DEFAULT ''`));
  }
  if (!sellerCols.has('opening_balance')) {
    alterStmts.push(db.prepare(`ALTER TABLE sellers ADD COLUMN opening_balance INTEGER NOT NULL DEFAULT 0`));
  }
  if (!sellerCols.has('credit_limit')) {
    alterStmts.push(db.prepare(`ALTER TABLE sellers ADD COLUMN credit_limit INTEGER NOT NULL DEFAULT 50000`));
  }
  if (!sellerCols.has('enforce_credit_limit')) {
    alterStmts.push(db.prepare(`ALTER TABLE sellers ADD COLUMN enforce_credit_limit INTEGER NOT NULL DEFAULT 0`));
  }

  const poCols = new Set((poInfo.results || []).map((c) => c.name));
  if (!poCols.has('due_date')) {
    alterStmts.push(db.prepare(`ALTER TABLE purchase_orders ADD COLUMN due_date TEXT NOT NULL DEFAULT ''`));
  }
  if (!poCols.has('total_weight_kg')) {
    alterStmts.push(db.prepare(`ALTER TABLE purchase_orders ADD COLUMN total_weight_kg REAL NOT NULL DEFAULT 0`));
  }
  if (!poCols.has('rate_per_kg')) {
    alterStmts.push(db.prepare(`ALTER TABLE purchase_orders ADD COLUMN rate_per_kg REAL NOT NULL DEFAULT 0`));
  }
  if (!poCols.has('delivery_charges')) {
    alterStmts.push(db.prepare(`ALTER TABLE purchase_orders ADD COLUMN delivery_charges INTEGER NOT NULL DEFAULT 0`));
  }

  for (const stmt of alterStmts) {
    await stmt.run();
  }

  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS seller_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        seller_id INTEGER NOT NULL,
        order_id INTEGER DEFAULT NULL,
        receipt_no TEXT NOT NULL DEFAULT '',
        payment_date TEXT NOT NULL,
        amount INTEGER NOT NULL DEFAULT 0,
        payment_method TEXT NOT NULL DEFAULT 'Cash',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (seller_id) REFERENCES sellers(id) ON DELETE CASCADE,
        FOREIGN KEY (order_id) REFERENCES purchase_orders(id) ON DELETE SET NULL
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_payments_seller ON seller_payments(seller_id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_payments_date ON seller_payments(payment_date DESC)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_payments_order ON seller_payments(order_id)`),
  ]);

  sellerFinanceSchemaReady = true;
}

export async function ensurePurchaseOrderSchema(db) {
  if (purchaseOrderSchemaReady) return;
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS purchase_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_no TEXT NOT NULL,
        seller_id INTEGER NOT NULL,
        order_date TEXT NOT NULL,
        due_date TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Cancelled')),
        grand_total INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        linked_record_id INTEGER DEFAULT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (seller_id) REFERENCES sellers(id) ON DELETE RESTRICT,
        FOREIGN KEY (linked_record_id) REFERENCES monthly_records(id) ON DELETE SET NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS purchase_order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        book_id INTEGER NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 1,
        unit_price INTEGER NOT NULL DEFAULT 0,
        discount_percent REAL NOT NULL DEFAULT 40,
        discounted_price INTEGER NOT NULL DEFAULT 0,
        line_total INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE RESTRICT
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_po_seller ON purchase_orders(seller_id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_po_date ON purchase_orders(order_date DESC)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_po_items_order ON purchase_order_items(order_id)`),
  ]);
  purchaseOrderSchemaReady = true;
}

export async function ensureBookStockSchema(db) {
  if (bookStockSchemaReady) return;
  const info = await db.prepare(`PRAGMA table_info(books)`).all();
  const cols = new Set((info.results || []).map((col) => col.name));
  const stmts = [];
  if (!cols.has('stock')) {
    stmts.push(db.prepare(`ALTER TABLE books ADD COLUMN stock INTEGER NOT NULL DEFAULT 0`));
  }
  if (!cols.has('weight_grams')) {
    stmts.push(db.prepare(`ALTER TABLE books ADD COLUMN weight_grams INTEGER NOT NULL DEFAULT 0`));
  }
  if (!cols.has('isbn_gtin')) {
    stmts.push(db.prepare(`ALTER TABLE books ADD COLUMN isbn_gtin TEXT NOT NULL DEFAULT ''`));
  }
  if (!cols.has('wc_product_id')) {
    stmts.push(db.prepare(`ALTER TABLE books ADD COLUMN wc_product_id INTEGER DEFAULT NULL`));
  }
  if (!cols.has('wc_parent_id')) {
    stmts.push(db.prepare(`ALTER TABLE books ADD COLUMN wc_parent_id INTEGER DEFAULT NULL`));
  }
  for (const stmt of stmts) {
    await stmt.run();
  }
  await db.batch([
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_books_wc_product_id ON books(wc_product_id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_books_isbn_gtin ON books(isbn_gtin)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS wc_webhook_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        wc_order_id INTEGER NOT NULL,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        items_json TEXT NOT NULL,
        unmatched_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(wc_order_id, action)
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_wc_logs_created ON wc_webhook_logs(created_at DESC)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS wc_webhook_deliveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        delivery_id TEXT NOT NULL DEFAULT '',
        topic TEXT NOT NULL DEFAULT '',
        wc_order_id INTEGER NOT NULL DEFAULT 0,
        action TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '',
        outcome TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT '',
        items_json TEXT NOT NULL DEFAULT '[]',
        unmatched_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_wc_deliveries_created ON wc_webhook_deliveries(created_at DESC)`),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_wc_deliveries_delivery_id ON wc_webhook_deliveries(delivery_id) WHERE delivery_id != ''`),
  ]);
  bookStockSchemaReady = true;
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

/**
 * Ensures the users and sessions tables exist in D1 (idempotent, runs once per isolate).
 */
export async function ensureAuthSchema(db) {
  if (authSchemaReady) return;
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'seller')),
        seller_id INTEGER UNIQUE,
        display_name TEXT NOT NULL DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (seller_id) REFERENCES sellers(id) ON DELETE CASCADE
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token_hash TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_users_seller ON users(seller_id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`),
  ]);
  authSchemaReady = true;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(value) {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

async function derivePbkdf2(password, salt, iterations) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return new Uint8Array(derivedBits);
}

/**
 * Hashes a plaintext password using PBKDF2-SHA256 with a random 16-byte salt.
 */
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(derived)}`;
}

/**
 * Verifies a plaintext password against a stored PBKDF2-SHA256 hash using constant-time comparison.
 */
export async function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1000) return false;

  const salt = base64ToBytes(parts[2]);
  const expected = base64ToBytes(parts[3]);
  const actual = await derivePbkdf2(password, salt, iterations);

  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual[i] ^ expected[i];
  }
  return diff === 0;
}

export function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function buildCookieString(value, request, maxAge) {
  const isHttps = new URL(request.url).protocol === 'https:';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export async function createSession(db, userId, request) {
  await ensureAuthSchema(db);
  const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
  const token = bytesToBase64Url(tokenBytes);
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

  await db
    .prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`)
    .bind(tokenHash, userId, expiresAt)
    .run();

  return buildCookieString(token, request, SESSION_TTL_SECONDS);
}

export async function revokeSession(request, db) {
  await ensureAuthSchema(db);
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE_NAME];
  if (token) {
    const tokenHash = await sha256Hex(token);
    await db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(tokenHash).run();
  }
  return buildCookieString('', request, 0);
}

export function sanitizeUserRow(row) {
  if (!row) return null;
  return {
    id: row.user_id ?? row.id,
    username: row.username,
    display_name: row.display_name || row.seller_name || row.username,
    role: row.role,
    seller_id: row.seller_id ?? null,
    seller_name: row.seller_name || null,
    seller_urdu_name: row.seller_urdu_name || null,
    seller_city: row.seller_city || null,
  };
}

/**
 * Resolves the currently authenticated user from the session cookie, or null if unauthenticated/expired.
 */
export async function getSessionUser(request, env) {
  await ensureAuthSchema(env.DB);
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT
       s.id AS session_id,
       s.expires_at,
       u.id AS user_id,
       u.username,
       u.display_name,
       u.role,
       u.seller_id,
       u.is_active,
       sel.name AS seller_name,
       sel.urdu_name AS seller_urdu_name,
       sel.city AS seller_city
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN sellers sel ON sel.id = u.seller_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first();

  if (!row) return null;

  if (Date.parse(row.expires_at) <= Date.now() || row.is_active !== 1) {
    await env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(row.session_id).run();
    return null;
  }

  if (row.role === 'seller' && !row.seller_id) {
    return null;
  }

  return sanitizeUserRow(row);
}

export async function hasAdminAccount(db) {
  await ensureAuthSchema(db);
  const res = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'`)
    .first();
  return (res?.cnt || 0) > 0;
}

/**
 * Requires an authenticated session. Returns { user } or { errorResponse }.
 */
export async function requireAuth(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) {
    return { errorResponse: json({ error: 'Authentication required.' }, 401) };
  }
  return { user };
}

/**
 * Requires an authenticated admin session. Returns { user } or { errorResponse }.
 */
export async function requireAdmin(request, env) {
  const auth = await requireAuth(request, env);
  if (auth.errorResponse) return auth;
  if (auth.user.role !== 'admin') {
    return { errorResponse: json({ error: 'Admin access required.' }, 403) };
  }
  return auth;
}

export function normalizeUsername(raw) {
  return String(raw || '').trim();
}

export function validateUsername(username) {
  if (!username || username.length < 3 || username.length > 40) {
    return 'Username must be between 3 and 40 characters.';
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(username)) {
    return 'Username may only contain letters, numbers, dots, underscores, and hyphens.';
  }
  return null;
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 6) {
    return 'Password must be at least 6 characters long.';
  }
  if (password.length > 128) {
    return 'Password must be 128 characters or fewer.';
  }
  return null;
}
