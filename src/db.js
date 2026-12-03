'use strict';

const Database = require('better-sqlite3');
const { TEXTURES_BASE } = require('./config');

const DEMO_PRODUCTS = [
  ['d1', 'Алмазная кирка', 'gear', 15, 1, 'Steve', 'X:120 Y:64 Z:-340', 'rare', TEXTURES_BASE + '/item/diamond_pickaxe.png'],
  ['d2', 'Блок незерита', 'block', 32, 8, 'Alex', 'X:-200 Y:12 Z:500', 'epic', TEXTURES_BASE + '/block/netherite_block.png'],
  ['d3', 'Эндер-жемчуг', 'material', 6, 16, 'Herobrine', 'X:0 Y:70 Z:0', 'uncommon', TEXTURES_BASE + '/item/ender_pearl.png'],
  ['d4', 'Зачарованная книга', 'book', 24, 1, 'Notch', 'X:300 Y:80 Z:-100', 'legendary', TEXTURES_BASE + '/item/enchanted_book.png'],
  ['d5', 'Золотое яблоко', 'food', 9, 4, 'Farmer_Bob', 'X:55 Y:65 Z:230', 'rare', TEXTURES_BASE + '/item/golden_apple.png'],
  ['d6', 'Дубовое бревно', 'nature', 3, 64, 'Lumberjack', 'X:-90 Y:70 Z:12', 'common', TEXTURES_BASE + '/block/oak_log.png'],
];

function columns(db, table) {
  return new Set(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((c) => c.name)
  );
}

/** Добавляет колонку, если её ещё нет. Возвращает true, если колонка была добавлена. */
function addColumn(db, table, name, definition) {
  if (columns(db, table).has(name)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  return true;
}

/**
 * Приводит схему к актуальной. Старые базы (от прежних версий сервера) обновляются на месте,
 * данные сохраняются.
 */
function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cat TEXT NOT NULL,
      price INTEGER NOT NULL,
      qty INTEGER NOT NULL DEFAULT 1,
      seller TEXT NOT NULL,
      coords TEXT NOT NULL,
      rarity TEXT NOT NULL DEFAULT 'common',
      icon TEXT,
      own INTEGER NOT NULL DEFAULT 0,
      owner_hash TEXT,
      created_at INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      buyer TEXT NOT NULL,
      buyer_lower TEXT,
      total INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      items TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS bans (
      nick TEXT PRIMARY KEY,
      nick_lower TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blocked (
      order_id TEXT PRIMARY KEY,
      by_ban INTEGER NOT NULL DEFAULT 0
    );
  `);

  // --- товары: владелец лота и дата создания ---
  addColumn(db, 'products', 'owner_hash', 'TEXT');
  addColumn(db, 'products', 'created_at', 'INTEGER NOT NULL DEFAULT 0');

  // --- заказы: дата изменения и нормализованный ник покупателя ---
  addColumn(db, 'orders', 'updated_at', 'INTEGER NOT NULL DEFAULT 0');
  if (addColumn(db, 'orders', 'buyer_lower', 'TEXT')) {
    const rows = db.prepare('SELECT id, buyer FROM orders').all();
    const upd = db.prepare('UPDATE orders SET buyer_lower = ? WHERE id = ?');
    db.transaction(() => {
      for (const row of rows) upd.run(String(row.buyer).toLowerCase(), row.id);
    })();
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_buyer_lower ON orders(buyer_lower)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC)');

  // --- баны: регистронезависимый ник ---
  if (addColumn(db, 'bans', 'nick_lower', 'TEXT')) {
    const rows = db.prepare('SELECT rowid, nick FROM bans').all();
    const upd = db.prepare('UPDATE bans SET nick_lower = ? WHERE rowid = ?');
    const del = db.prepare('DELETE FROM bans WHERE rowid = ?');
    db.transaction(() => {
      const seen = new Set();
      for (const row of rows) {
        const key = String(row.nick).toLowerCase();
        if (seen.has(key)) del.run(row.rowid);
        else {
          seen.add(key);
          upd.run(key, row.rowid);
        }
      }
    })();
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_bans_nick_lower ON bans(nick_lower)');

  // --- блокировки заказов: причина (вручную или из-за бана) ---
  addColumn(db, 'blocked', 'by_ban', 'INTEGER NOT NULL DEFAULT 0');
}

/** Заполняет пустую базу демо-товарами. Возвращает true, если товары были добавлены. */
function seedDemoProducts(db) {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM products').get();
  if (count > 0) return false;

  const now = Date.now();
  const insert = db.prepare(`
    INSERT INTO products (id, name, cat, price, qty, seller, coords, rarity, icon, own, owner_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)
  `);
  db.transaction(() => {
    DEMO_PRODUCTS.forEach((row, i) => insert.run(...row, now - i));
  })();
  return true;
}

function openDb(config) {
  const db = new Database(config.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  if (config.seedDemo && seedDemoProducts(db)) {
    console.log('Залиты демо-товары (база была пустой)');
  }
  return db;
}

module.exports = { openDb, migrate, seedDemoProducts };
