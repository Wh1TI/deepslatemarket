'use strict';

const crypto = require('node:crypto');
const { AppError } = require('./errors');

const newId = (prefix) => prefix + crypto.randomBytes(8).toString('hex');

function parseItems(json) {
  try {
    const items = JSON.parse(json);
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

/** Слой доступа к данным: весь SQL собран здесь, роутеры только проверяют права и входные данные. */
function createStore(db) {
  const q = {
    productList: db.prepare(`
      SELECT id, name, cat, price, qty, seller, coords, rarity, icon, owner_hash, created_at
      FROM products ORDER BY created_at DESC, rowid ASC
    `),
    productGet: db.prepare(`
      SELECT id, name, cat, price, qty, seller, coords, rarity, icon, owner_hash, created_at
      FROM products WHERE id = ?
    `),
    productInsert: db.prepare(`
      INSERT INTO products (id, name, cat, price, qty, seller, coords, rarity, icon, own, owner_hash, created_at)
      VALUES (@id, @name, @cat, @price, @qty, @seller, @coords, @rarity, @icon, 0, @owner_hash, @created_at)
    `),
    productUpdate: db.prepare(`
      UPDATE products
      SET name = @name, cat = @cat, price = @price, qty = @qty,
          seller = @seller, coords = @coords, rarity = @rarity, icon = @icon
      WHERE id = @id
    `),
    productDelete: db.prepare('DELETE FROM products WHERE id = ?'),
    productDecQty: db.prepare('UPDATE products SET qty = qty - ? WHERE id = ?'),
    productIncQty: db.prepare('UPDATE products SET qty = qty + ? WHERE id = ?'),

    orderList: db.prepare(`
      SELECT o.*, (b.order_id IS NOT NULL) AS blocked
      FROM orders o LEFT JOIN blocked b ON b.order_id = o.id
      ORDER BY o.created_at DESC
    `),
    orderListDone: db.prepare(`
      SELECT o.*, (b.order_id IS NOT NULL) AS blocked
      FROM orders o LEFT JOIN blocked b ON b.order_id = o.id
      WHERE o.status = 'done'
    `),
    orderGet: db.prepare(`
      SELECT o.*, (b.order_id IS NOT NULL) AS blocked
      FROM orders o LEFT JOIN blocked b ON b.order_id = o.id
      WHERE o.id = ?
    `),
    orderInsert: db.prepare(`
      INSERT INTO orders (id, buyer, buyer_lower, total, status, items, created_at, updated_at)
      VALUES (@id, @buyer, @buyer_lower, @total, 'new', @items, @now, @now)
    `),
    orderSetStatus: db.prepare(
      'UPDATE orders SET status = @to, updated_at = @now WHERE id = @id AND status = @from'
    ),
    orderDelete: db.prepare('DELETE FROM orders WHERE id = ?'),
    ordersByBuyer: db.prepare('SELECT id FROM orders WHERE buyer_lower = ?'),
    // Ручная блокировка админом (by_ban = 0) — может перекрывать автоматическую.
    blockInsert: db.prepare(`
      INSERT INTO blocked (order_id, by_ban) VALUES (?, 0)
      ON CONFLICT(order_id) DO UPDATE SET by_ban = 0
    `),
    // Автоматическая блокировка из-за бана — не трогает заказы, заблокированные вручную.
    blockInsertByBan: db.prepare('INSERT OR IGNORE INTO blocked (order_id, by_ban) VALUES (?, 1)'),
    blockDelete: db.prepare('DELETE FROM blocked WHERE order_id = ?'),
    blockDeleteByBuyer: db.prepare(`
      DELETE FROM blocked
      WHERE by_ban = 1 AND order_id IN (SELECT id FROM orders WHERE buyer_lower = ?)
    `),

    banList: db.prepare(`
      SELECT nick, created_at,
        (SELECT COUNT(*) FROM blocked b JOIN orders o ON o.id = b.order_id WHERE o.buyer_lower = bans.nick_lower)
          AS blocked_orders
      FROM bans ORDER BY created_at DESC
    `),
    banGet: db.prepare('SELECT nick, created_at FROM bans WHERE nick_lower = ?'),
    banInsert: db.prepare('INSERT INTO bans (nick, nick_lower, created_at) VALUES (?, ?, ?)'),
    banDelete: db.prepare('DELETE FROM bans WHERE nick_lower = ?'),
  };

  // ---------- товары ----------
  const products = {
    list: () => q.productList.all(),
    get: (id) => q.productGet.get(id),
    create(data, ownerHash) {
      const id = newId('p');
      q.productInsert.run({ ...data, id, owner_hash: ownerHash || null, created_at: Date.now() });
      return q.productGet.get(id);
    },
    update(id, data) {
      q.productUpdate.run({ ...data, id });
      return q.productGet.get(id);
    },
    remove(id) {
      return q.productDelete.run(id).changes > 0;
    },
  };

  // ---------- заказы ----------
  const serializeOrder = (row) => ({
    id: row.id,
    buyer: row.buyer,
    total: row.total,
    status: row.status,
    items: parseItems(row.items),
    created_at: row.created_at,
    updated_at: row.updated_at || row.created_at,
    blocked: !!row.blocked,
  });

  /** Возвращает на склад то, что не было доставлено. */
  const restoreStock = (row) => {
    if (row.status === 'done') return;
    for (const item of parseItems(row.items)) {
      const qty = item && Number(item.qty);
      if (item && typeof item.id === 'string' && Number.isInteger(qty) && qty > 0) {
        q.productIncQty.run(qty, item.id);
      }
    }
  };

  const orders = {
    list: () => q.orderList.all().map(serializeOrder),
    get(id) {
      const row = q.orderGet.get(id);
      return row ? serializeOrder(row) : undefined;
    },

    /** Создаёт заказ: проверяет остатки, списывает их и считает сумму по ценам из базы. */
    create: db.transaction((buyer, items) => {
      let total = 0;
      const snapshot = [];
      for (const item of items) {
        const p = q.productGet.get(item.id);
        if (!p) throw new AppError(404, 'Один из товаров больше не существует');
        if (p.qty < item.qty) {
          throw new AppError(409, `Недостаточно «${p.name}» на складе: доступно ${p.qty}`);
        }
        q.productDecQty.run(item.qty, p.id);
        total += p.price * item.qty;
        snapshot.push({
          id: p.id,
          name: p.name,
          qty: item.qty,
          price: p.price,
          seller: p.seller,
          coords: p.coords,
          icon: p.icon || '',
        });
      }
      const now = Date.now();
      const id = newId('o');
      q.orderInsert.run({
        id,
        buyer,
        buyer_lower: buyer.toLowerCase(),
        total,
        items: JSON.stringify(snapshot),
        now,
      });
      return serializeOrder(q.orderGet.get(id));
    }),

    /** Меняет статус только если заказ всё ещё в ожидаемом статусе (защита от гонок). */
    setStatus(id, to, from) {
      const res = q.orderSetStatus.run({ id, to, from, now: Date.now() });
      return res.changes ? orders.get(id) : undefined;
    },

    remove: db.transaction((id) => {
      const row = q.orderGet.get(id);
      if (!row) return false;
      restoreStock(row);
      q.blockDelete.run(id);
      return q.orderDelete.run(id).changes > 0;
    }),

    clear: db.transaction((scope) => {
      const rows = scope === 'done' ? q.orderListDone.all() : q.orderList.all();
      for (const row of rows) {
        restoreStock(row);
        q.blockDelete.run(row.id);
        q.orderDelete.run(row.id);
      }
      return rows.length;
    }),

    block(id) {
      q.blockInsert.run(id);
    },
    unblock(id) {
      return q.blockDelete.run(id).changes > 0;
    },
  };

  // ---------- баны ----------
  const bans = {
    list: () => q.banList.all(),
    isBanned: (nick) => !!q.banGet.get(String(nick).toLowerCase()),

    /** Банит ник и автоматически блокирует все его заказы. */
    add: db.transaction((nick) => {
      const key = nick.toLowerCase();
      if (q.banGet.get(key)) return { already: true };
      q.banInsert.run(nick, key, Date.now());
      for (const row of q.ordersByBuyer.all(key)) q.blockInsertByBan.run(row.id);
      return { already: false };
    }),

    /** Разбанивает ник и снимает только те блокировки, которые были поставлены из-за бана. */
    remove: db.transaction((nick) => {
      const key = String(nick).toLowerCase();
      const changes = q.banDelete.run(key).changes;
      q.blockDeleteByBuyer.run(key);
      return changes > 0;
    }),
  };

  return { products, orders, bans };
}

module.exports = { createStore };
