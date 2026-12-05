PRAGMA foreign_keys = ON;

-- 1. Sellers / Consignment Partners
CREATE TABLE IF NOT EXISTS sellers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  urdu_name TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  default_discount REAL NOT NULL DEFAULT 25,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  opening_balance INTEGER NOT NULL DEFAULT 0,
  credit_limit INTEGER NOT NULL DEFAULT 50000,
  enforce_credit_limit INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Master Book Catalog
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  publisher TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'ur' CHECK (language IN ('ur', 'ar', 'en')),
  retail_price INTEGER NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  weight_grams INTEGER NOT NULL DEFAULT 0,
  isbn_gtin TEXT NOT NULL DEFAULT '',
  wc_product_id INTEGER DEFAULT NULL,
  wc_parent_id INTEGER DEFAULT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  custom_discount REAL DEFAULT NULL
);

-- 2b. Publishers & Default Discounts
CREATE TABLE IF NOT EXISTS publishers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  default_discount REAL DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3. Monthly Consignment / Exchange / Sales Records
CREATE TABLE IF NOT EXISTS monthly_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id INTEGER NOT NULL,
  month_label TEXT NOT NULL,
  record_date TEXT NOT NULL,
  record_type TEXT NOT NULL DEFAULT 'Purchase',
  grand_total INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (seller_id) REFERENCES sellers(id) ON DELETE RESTRICT
);

-- 4. Line Items per Monthly Record
CREATE TABLE IF NOT EXISTS record_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL,
  book_id INTEGER NOT NULL,
  copies INTEGER NOT NULL DEFAULT 1,
  item_date TEXT NOT NULL DEFAULT '',
  unit_price INTEGER NOT NULL DEFAULT 0,
  discount_percent REAL NOT NULL DEFAULT 25,
  discounted_price INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (record_id) REFERENCES monthly_records(id) ON DELETE CASCADE,
  FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE RESTRICT
);

-- 5. Authentication Accounts (Admin & Consignment Sellers)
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
);

-- 6. User Sessions
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 7. Seller Purchase Orders / Invoices (Ibn al-Arabi Foundation)
CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no TEXT NOT NULL,
  seller_id INTEGER NOT NULL,
  order_date TEXT NOT NULL,
  due_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Cancelled')),
  total_weight_kg REAL NOT NULL DEFAULT 0,
  rate_per_kg REAL NOT NULL DEFAULT 0,
  delivery_charges INTEGER NOT NULL DEFAULT 0,
  grand_total INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  linked_record_id INTEGER DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (seller_id) REFERENCES sellers(id) ON DELETE RESTRICT,
  FOREIGN KEY (linked_record_id) REFERENCES monthly_records(id) ON DELETE SET NULL
);

-- 8. Line Items per Purchase Order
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
);

-- 9. Payments Received from Sellers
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
);

-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_books_active_title ON books(is_active, title);
CREATE INDEX IF NOT EXISTS idx_books_publisher ON books(publisher);
CREATE INDEX IF NOT EXISTS idx_books_wc_product_id ON books(wc_product_id);
CREATE INDEX IF NOT EXISTS idx_books_isbn_gtin ON books(isbn_gtin);
CREATE INDEX IF NOT EXISTS idx_records_seller ON monthly_records(seller_id);
CREATE INDEX IF NOT EXISTS idx_records_date ON monthly_records(record_date DESC);
CREATE INDEX IF NOT EXISTS idx_record_items_record ON record_items(record_id);
CREATE INDEX IF NOT EXISTS idx_record_items_book ON record_items(book_id);
CREATE INDEX IF NOT EXISTS idx_users_seller ON users(seller_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_po_seller ON purchase_orders(seller_id);
CREATE INDEX IF NOT EXISTS idx_po_date ON purchase_orders(order_date DESC);
CREATE INDEX IF NOT EXISTS idx_po_items_order ON purchase_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_seller ON seller_payments(seller_id);
CREATE INDEX IF NOT EXISTS idx_payments_date ON seller_payments(payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_payments_order ON seller_payments(order_id);

-- 10. WooCommerce Order Webhook Idempotency & Audit Logs
CREATE TABLE IF NOT EXISTS wc_webhook_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wc_order_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL,
  items_json TEXT NOT NULL,
  unmatched_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(wc_order_id, action)
);
CREATE INDEX IF NOT EXISTS idx_wc_logs_created ON wc_webhook_logs(created_at DESC);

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
);
CREATE INDEX IF NOT EXISTS idx_wc_deliveries_created ON wc_webhook_deliveries(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wc_deliveries_delivery_id ON wc_webhook_deliveries(delivery_id) WHERE delivery_id != '';

-- ============================================================
-- Sample Seed Data (Sellers, Urdu/Arabic/English Books & Ledgers)
-- ============================================================

INSERT INTO sellers (name, urdu_name, city, default_discount, phone) VALUES
  ('Ahmed Book Corporation', 'احمد بک کارپوریشن', 'Lahore', 25, '042-37224510'),
  ('Sang-e-Meel Publications', 'سنگِ میل پبلیکیشنز', 'Lahore', 30, '042-37220100'),
  ('Maktaba-e-Daniyal', 'مکتبہ دانیال', 'Karachi', 25, '021-35830244'),
  ('Darussalam Publishers', 'دارالسلام پبلشرز', 'Rawalpindi', 35, '051-5512801');

INSERT INTO books (title, publisher, language, retail_price, is_active) VALUES
  ('آبِ گم', 'سنگِ میل پبلیکیشنز', 'ur', 1800, 1),
  ('راجہ گدھ', 'سنگِ میل پبلیکیشنز', 'ur', 1600, 1),
  ('شہاب نامہ', 'سنگِ میل پبلیکیشنز', 'ur', 2800, 1),
  ('اُداس نسلیں', 'سنگِ میل پبلیکیشنز', 'ur', 1950, 1),
  ('کلیاتِ اقبال (اردو)', 'اقبال اکادمی پاکستان', 'ur', 1500, 1),
  ('غبارِ خاطر', 'مکتبہ جمال', 'ur', 1200, 1),
  ('زاویہ (حصہ اول)', 'سنگِ میل پبلیکیشنز', 'ur', 1400, 1),
  ('الرحیق المختوم', 'المکتبۃ السلفیۃ', 'ar', 2200, 1),
  ('رياض الصالحين', 'دارالسلام', 'ar', 1900, 1),
  ('مقدمة ابن خلدون', 'دار الفكر', 'ar', 3200, 1),
  ('Pakistan: A Hard Country', 'Penguin Books', 'en', 2400, 1),
  ('The Reconstruction of Religious Thought in Islam', 'Oxford University Press', 'en', 1650, 1),
  ('Jinnah of Pakistan', 'Oxford University Press', 'en', 2100, 1),
  ('A History of Urdu Literature', 'Oxford University Press', 'en', 2600, 1);

-- Sample Monthly Records
INSERT INTO monthly_records (seller_id, month_label, record_date, record_type, grand_total, notes) VALUES
  (1, 'October 2026', '2026-10-28', 'Purchase', 13875, 'Monthly consignment settled via Lahore cargo.'),
  (2, 'November 2026', '2026-11-15', 'Sale', 13545, 'Direct cash purchase batch for winter display.');

INSERT INTO record_items (record_id, book_id, copies, item_date, unit_price, discount_percent, discounted_price, line_total) VALUES
  (1, 1, 5, '2026-10-12', 1800, 25, 1350, 6750),
  (1, 5, 3, '2026-10-18', 1500, 25, 1125, 3375),
  (1, 11, 2, '2026-10-25', 2500, 25, 1875, 3750),
  (2, 2, 4, '2026-11-10', 1600, 30, 1120, 4480),
  (2, 3, 3, '2026-11-12', 2800, 30, 1960, 5880),
  (2, 9, 2, '2026-11-15', 1900, 30, 1330, 2660),
  (2, 12, 1, '2026-11-15', 750, 30, 525, 525);