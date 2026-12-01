const express = require('express');
const Database = require('better-sqlite3');
const path = require('path');

const app = express();
const db = new Database('market.db');

app.use(express.json());
app.use(express.static(__dirname));

// ---- Инициализация таблиц ----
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
    own INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    buyer TEXT NOT NULL,
    total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    items TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bans (
    nick TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS blocked (
    order_id TEXT PRIMARY KEY
  );
`);

// ---- ТОВАРЫ ----
app.get('/api/products', (req, res) => {
  const rows = db.prepare('SELECT * FROM products').all();
  rows.forEach(r => { r.own = !!r.own; });
  res.json(rows);
});

app.post('/api/products', (req, res) => {
  const p = req.body;
  const id = p.id || 'p' + Date.now();
  db.prepare(`INSERT INTO products (id,name,cat,price,qty,seller,coords,rarity,icon,own)
              VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(id, p.name, p.cat, p.price, p.qty||1, p.seller, p.coords, p.rarity||'common', p.icon||'', p.own?1:0);
  res.json({ id });
});

app.put('/api/products/:id', (req, res) => {
  const p = req.body;
  db.prepare(`UPDATE products SET name=?,cat=?,price=?,qty=?,seller=?,coords=?,rarity=?,icon=? WHERE id=?`)
    .run(p.name, p.cat, p.price, p.qty||1, p.seller, p.coords, p.rarity||'common', p.icon||'', req.params.id);
  res.json({ ok: true });
});

app.delete('/api/products/:id', (req, res) => {
  db.prepare('DELETE FROM products WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ---- ЗАКАЗЫ ----
app.get('/api/orders', (req, res) => {
  const orders = db.prepare('SELECT * FROM orders ORDER BY created_at DESC').all();
  const blocked = db.prepare('SELECT order_id FROM blocked').all().map(r => r.order_id);
  orders.forEach(o => {
    o.items = JSON.parse(o.items);
    o.blocked = blocked.includes(o.id);
  });
  res.json(orders);
});

app.post('/api/orders', (req, res) => {
  const { buyer, items, total } = req.body;
  if (!buyer || !items || !items.length) {
    return res.status(400).json({ error: 'Нужен ник и хотя бы один товар' });
  }
  const id = 'o' + Date.now();
  db.prepare('INSERT INTO orders (id,buyer,total,status,items,created_at) VALUES (?,?,?,?,?,?)')
    .run(id, buyer, total, 'new', JSON.stringify(items), Date.now());
  res.json({ id });
});

app.post('/api/orders/:id/take', (req, res) => {
  db.prepare("UPDATE orders SET status='taken' WHERE id=?").run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/orders/:id/done', (req, res) => {
  db.prepare("UPDATE orders SET status='done' WHERE id=?").run(req.params.id);
  res.json({ ok: true });
});

app.delete('/api/orders/:id', (req, res) => {
  db.prepare('DELETE FROM orders WHERE id=?').run(req.params.id);
  db.prepare('DELETE FROM blocked WHERE order_id=?').run(req.params.id);
  res.json({ ok: true });
});

// ---- БЛОКИРОВКА ----
app.post('/api/orders/:id/block', (req, res) => {
  db.prepare('INSERT OR IGNORE INTO blocked (order_id) VALUES (?)').run(req.params.id);
  res.json({ ok: true });
});
app.delete('/api/orders/:id/block', (req, res) => {
  db.prepare('DELETE FROM blocked WHERE order_id=?').run(req.params.id);
  res.json({ ok: true });
});

// ---- БАНЫ ----
app.get('/api/bans', (req, res) => {
  res.json(db.prepare('SELECT nick FROM bans').all().map(r => r.nick));
});
app.post('/api/bans', (req, res) => {
  const { nick } = req.body;
  if (!nick) return res.status(400).json({ error: 'nick required' });
  db.prepare('INSERT OR IGNORE INTO bans (nick,created_at) VALUES (?,?)').run(nick, Date.now());
  res.json({ ok: true });
});
app.delete('/api/bans/:nick', (req, res) => {
  db.prepare('DELETE FROM bans WHERE nick=?').run(req.params.nick);
  res.json({ ok: true });
});

// ---- SEED: если товаров нет — залить дефолтные ----
const cnt = db.prepare('SELECT COUNT(*) as c FROM products').get().c;
if (cnt === 0) {
  const MC = 'https://raw.githubusercontent.com/InventivetalentDev/minecraft-assets/1.20.1/assets/minecraft/textures';
  const seed = [
    ['d1','Алмазная кирка','gear',15,1,'Steve','X:120 Y:64 Z:-340','rare',MC+'/item/diamond_pickaxe.png'],
    ['d2','Блок незерита','block',32,8,'Alex','X:-200 Y:12 Z:500','epic',MC+'/block/netherite_block.png'],
    ['d3','Эндер-жемчуг','material',6,16,'Herobrine','X:0 Y:70 Z:0','uncommon',MC+'/item/ender_pearl.png'],
    ['d4','Зачарованная книга','book',24,1,'Notch','X:300 Y:80 Z:-100','legendary',MC+'/item/enchanted_book.png'],
    ['d5','Золотое яблоко','food',9,4,'Farmer_Bob','X:55 Y:65 Z:230','rare',MC+'/item/golden_apple.png'],
    ['d6','Дубовое бревно','nature',3,64,'Lumberjack','X:-90 Y:70 Z:12','common',MC+'/block/oak_log.png']
  ];
  const ins = db.prepare('INSERT INTO products (id,name,cat,price,qty,seller,coords,rarity,icon,own) VALUES (?,?,?,?,?,?,?,?,?,0)');
  seed.forEach(s => ins.run(...s));
  console.log('Залиты дефолтные товары');
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log('===========================================');
  console.log('  DEEPSLATE SERVER запущен');
  console.log('  Витрина:  http://localhost:' + PORT + '/index.html');
  console.log('  Курьер:   http://localhost:' + PORT + '/courier.html');
  console.log('  Админка:  http://localhost:' + PORT + '/admin.html');
  console.log('===========================================');
});
