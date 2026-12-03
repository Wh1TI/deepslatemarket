'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

const ADMIN_PASSWORD = 'admin-secret';
const COURIER_PASSWORD = 'courier-secret';
const OWNER = 'owner-token-0123456789abcdef';
const STRANGER = 'stranger-token-0123456789abcd';

const NEW_PRODUCT = {
  name: 'Тестовый лот',
  cat: 'gear',
  price: 10,
  qty: 5,
  seller: 'Tester',
  coords: 'X:1 Y:2 Z:3',
  rarity: 'rare',
  icon: 'https://example.com/icon.png',
};

/** Поднимает сервер на свободном порту с отдельной временной базой. */
async function startServer(envOverrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deepslate-test-'));
  const config = loadConfig({
    PORT: '0',
    DB_PATH: path.join(dir, 'test.db'),
    ADMIN_PASSWORD,
    COURIER_PASSWORD,
    SESSION_SECRET: 'test-secret',
    LOG_REQUESTS: '0',
    ...envOverrides,
  });

  const log = console.log;
  console.log = () => {};
  let db;
  try {
    db = openDb(config);
  } finally {
    console.log = log;
  }

  const app = createApp({ db, config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function request(method, url, { body, token, clientToken, headers: extra } = {}) {
    const headers = { ...extra };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    if (clientToken) headers['X-Client-Token'] = clientToken;
    const res = await fetch(base + url, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      /* ответ не в JSON */
    }
    return { status: res.status, data, text, headers: res.headers };
  }

  async function login(role, password) {
    const res = await request('POST', '/api/auth/login', { body: { role, password } });
    assert.equal(res.status, 200, res.text);
    return res.data.token;
  }

  async function createProduct(overrides = {}, clientToken = OWNER) {
    const res = await request('POST', '/api/products', {
      body: { ...NEW_PRODUCT, ...overrides },
      clientToken,
    });
    assert.equal(res.status, 201, res.text);
    return res.data.id;
  }

  async function createOrder(buyer, items) {
    const res = await request('POST', '/api/orders', { body: { buyer, items } });
    assert.equal(res.status, 201, res.text);
    return res.data.id;
  }

  async function productById(id) {
    const res = await request('GET', '/api/products');
    return res.data.find((p) => p.id === id);
  }

  async function close() {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return { request, login, createProduct, createOrder, productById, close };
}

// ---------------------------------------------------------------- публичные ручки

test('health и meta отдаются без авторизации', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const health = await srv.request('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');

  const meta = await srv.request('GET', '/api/meta');
  assert.equal(meta.status, 200);
  assert.ok(meta.data.categories.some((c) => c.id === 'gear'));
  assert.ok(meta.data.rarities.some((r) => r.id === 'legendary'));
  assert.ok(meta.data.diamond.startsWith('https://'));
  assert.equal(meta.data.limits.name, 60);
});

test('каталог: демо-товары на месте, секреты не утекают', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const res = await srv.request('GET', '/api/products');
  assert.equal(res.status, 200);
  assert.equal(res.data.length, 6);
  assert.equal(res.data[0].id, 'd1');
  for (const lot of res.data) {
    assert.equal(typeof lot.own, 'boolean');
    assert.equal(lot.owner_hash, undefined);
  }
});

test('создание лота: сервер проверяет все поля', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const bad = [
    { ...NEW_PRODUCT, name: '' },
    { ...NEW_PRODUCT, name: 'x'.repeat(61) },
    { ...NEW_PRODUCT, cat: 'unknown' },
    { ...NEW_PRODUCT, price: 0 },
    { ...NEW_PRODUCT, price: 1.5 },
    { ...NEW_PRODUCT, price: 'abc' },
    { ...NEW_PRODUCT, qty: -1 },
    { ...NEW_PRODUCT, seller: 'a' },
    { ...NEW_PRODUCT, seller: '<script>' },
    { ...NEW_PRODUCT, coords: '' },
    { ...NEW_PRODUCT, rarity: 'mythic' },
    { ...NEW_PRODUCT, icon: 'javascript:alert(1)' },
    { ...NEW_PRODUCT, icon: 'http://insecure.example/i.png' },
    { ...NEW_PRODUCT, icon: 'data:image/png;base64,AAAA' },
  ];
  for (const body of bad) {
    const res = await srv.request('POST', '/api/products', { body });
    assert.equal(res.status, 400, `ожидался 400 для ${JSON.stringify(body)}`);
    assert.equal(typeof res.data.error, 'string');
  }

  const ok = await srv.request('POST', '/api/products', { body: { ...NEW_PRODUCT, icon: '' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.product.icon, '');
  assert.equal(ok.data.product.own, false, 'без токена лот не считается своим');
});

test('владение лотом: чужой не может изменить или удалить', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const id = await srv.createProduct();

  // Автор видит лот как свой
  const mine = await srv.request('GET', '/api/products', { clientToken: OWNER });
  assert.equal(mine.data.find((p) => p.id === id).own, true);

  // Чужой — нет, и изменить/удалить не может
  const stranger = await srv.request('GET', '/api/products', { clientToken: STRANGER });
  assert.equal(stranger.data.find((p) => p.id === id).own, false);
  const edit = await srv.request('PUT', `/api/products/${id}`, {
    body: { ...NEW_PRODUCT, name: 'Взломан' },
    clientToken: STRANGER,
  });
  assert.equal(edit.status, 403);
  const del = await srv.request('DELETE', `/api/products/${id}`, { clientToken: STRANGER });
  assert.equal(del.status, 403);
  assert.equal((await srv.productById(id)).name, NEW_PRODUCT.name);

  // Автор может
  const edited = await srv.request('PUT', `/api/products/${id}`, {
    body: { ...NEW_PRODUCT, name: 'Обновлён' },
    clientToken: OWNER,
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.product.name, 'Обновлён');

  // Админ может всё
  const admin = await srv.login('admin', ADMIN_PASSWORD);
  const adminEdit = await srv.request('PUT', `/api/products/${id}`, {
    body: { ...NEW_PRODUCT, name: 'Админ' },
    token: admin,
  });
  assert.equal(adminEdit.status, 200);
  const adminDel = await srv.request('DELETE', `/api/products/${id}`, { token: admin });
  assert.equal(adminDel.status, 200);
  assert.equal(await srv.productById(id), undefined);
});

// ---------------------------------------------------------------- заказы

test('заказ: сумму считает сервер, остаток списывается', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const id = await srv.createProduct({ price: 10, qty: 5 });

  // Клиент подделывает сумму — сервер её игнорирует.
  const order = await srv.request('POST', '/api/orders', {
    body: { buyer: 'Buyer', items: [{ id, qty: 2 }], total: -100 },
  });
  assert.equal(order.status, 201);
  assert.equal(order.data.total, 20);
  assert.deepEqual(order.data.items.map((i) => [i.id, i.qty, i.price]), [[id, 2, 10]]);

  assert.equal((await srv.productById(id)).qty, 3);
});

test('заказ: при нехватке товара ничего не списывается', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const a = await srv.createProduct({ name: 'A', qty: 1 });
  const b = await srv.createProduct({ name: 'B', qty: 5 });

  // Сначала списывается B, потом не хватает A — транзакция должна откатить и B.
  const res = await srv.request('POST', '/api/orders', {
    body: { buyer: 'Buyer', items: [{ id: b, qty: 2 }, { id: a, qty: 2 }] },
  });
  assert.equal(res.status, 409);
  assert.match(res.data.error, /Недостаточно/);
  assert.equal((await srv.productById(a)).qty, 1);
  assert.equal((await srv.productById(b)).qty, 5, 'транзакция откатилась целиком');

  const empty = await srv.request('POST', '/api/orders', { body: { buyer: 'Buyer', items: [] } });
  assert.equal(empty.status, 400);
  const junk = await srv.request('POST', '/api/orders', { body: { buyer: 'Buyer', items: 'abc' } });
  assert.equal(junk.status, 400);
  const noNick = await srv.request('POST', '/api/orders', { body: { items: [{ id: a, qty: 1 }] } });
  assert.equal(noNick.status, 400);
  const ghost = await srv.request('POST', '/api/orders', {
    body: { buyer: 'Buyer', items: [{ id: 'nope', qty: 1 }] },
  });
  assert.equal(ghost.status, 404);
});

test('заказы видны только курьеру и админу', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  await srv.createOrder('Buyer', [{ id: 'd1', qty: 1 }]);

  const anon = await srv.request('GET', '/api/orders');
  assert.equal(anon.status, 401);

  const courier = await srv.login('courier', COURIER_PASSWORD);
  const asCourier = await srv.request('GET', '/api/orders', { token: courier });
  assert.equal(asCourier.status, 200);
  assert.equal(asCourier.data.length, 1);
  assert.equal(asCourier.data[0].buyer, 'Buyer');
  assert.equal(asCourier.data[0].blocked, false);

  const admin = await srv.login('admin', ADMIN_PASSWORD);
  const asAdmin = await srv.request('GET', '/api/orders', { token: admin });
  assert.equal(asAdmin.status, 200);
});

test('статусы заказа: только допустимые переходы', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const id = await srv.createOrder('Buyer', [{ id: 'd1', qty: 1 }]);
  const courier = await srv.login('courier', COURIER_PASSWORD);

  // Без входа нельзя
  assert.equal((await srv.request('POST', `/api/orders/${id}/take`)).status, 401);

  // new -> taken
  const taken = await srv.request('POST', `/api/orders/${id}/take`, { token: courier });
  assert.equal(taken.status, 200);
  assert.equal(taken.data.status, 'taken');

  // повторное взятие не ошибка
  assert.equal((await srv.request('POST', `/api/orders/${id}/take`, { token: courier })).status, 200);

  // taken -> new -> taken -> done
  assert.equal((await srv.request('POST', `/api/orders/${id}/release`, { token: courier })).data.status, 'new');
  assert.equal((await srv.request('POST', `/api/orders/${id}/take`, { token: courier })).data.status, 'taken');
  assert.equal((await srv.request('POST', `/api/orders/${id}/done`, { token: courier })).data.status, 'done');

  // done -> new нельзя, done -> taken можно (отмена ошибки)
  assert.equal((await srv.request('POST', `/api/orders/${id}/release`, { token: courier })).status, 409);
  assert.equal((await srv.request('POST', `/api/orders/${id}/take`, { token: courier })).data.status, 'taken');

  const missing = await srv.request('POST', '/api/orders/nope/take', { token: courier });
  assert.equal(missing.status, 404);
});

test('удаление заказа возвращает остаток, доставленного — нет', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const admin = await srv.login('admin', ADMIN_PASSWORD);
  const courier = await srv.login('courier', COURIER_PASSWORD);
  const lot = await srv.createProduct({ qty: 5 });

  // Не доставлен: остаток возвращается
  const o1 = await srv.createOrder('Buyer', [{ id: lot, qty: 2 }]);
  assert.equal((await srv.productById(lot)).qty, 3);
  assert.equal((await srv.request('DELETE', `/api/orders/${o1}`, { token: admin })).status, 200);
  assert.equal((await srv.productById(lot)).qty, 5);

  // Доставлен: остаток не возвращается
  const o2 = await srv.createOrder('Buyer', [{ id: lot, qty: 2 }]);
  await srv.request('POST', `/api/orders/${o2}/take`, { token: courier });
  await srv.request('POST', `/api/orders/${o2}/done`, { token: courier });
  await srv.request('DELETE', `/api/orders/${o2}`, { token: admin });
  assert.equal((await srv.productById(lot)).qty, 3);

  // Курьер удалять не может
  const o3 = await srv.createOrder('Buyer', [{ id: lot, qty: 1 }]);
  assert.equal((await srv.request('DELETE', `/api/orders/${o3}`, { token: courier })).status, 403);

  // Очистка: только завершённые или все
  assert.equal((await srv.request('DELETE', '/api/orders', { token: admin })).status, 400);

  const o4 = await srv.createOrder('Buyer', [{ id: lot, qty: 1 }]);
  await srv.request('POST', `/api/orders/${o4}/take`, { token: courier });
  await srv.request('POST', `/api/orders/${o4}/done`, { token: courier });

  const doneOnly = await srv.request('DELETE', '/api/orders?scope=done', { token: admin });
  assert.equal(doneOnly.data.deleted, 1);
  assert.equal((await srv.productById(lot)).qty, 1, 'завершённый заказ остаток не возвращает');

  const all = await srv.request('DELETE', '/api/orders?scope=all', { token: admin });
  assert.equal(all.data.deleted, 1);
  assert.equal((await srv.productById(lot)).qty, 2, 'недоставленный заказ вернул остаток');
  assert.equal((await srv.request('GET', '/api/orders', { token: admin })).data.length, 0);
});

// ---------------------------------------------------------------- баны

test('баны: блокируют заказы и запрещают покупки', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const admin = await srv.login('admin', ADMIN_PASSWORD);
  const courier = await srv.login('courier', COURIER_PASSWORD);

  const o1 = await srv.createOrder('Griefer', [{ id: 'd1', qty: 1 }]);
  const o2 = await srv.createOrder('Mixed', [{ id: 'd2', qty: 1 }]);
  const o3 = await srv.createOrder('Mixed', [{ id: 'd3', qty: 1 }]);
  const o4 = await srv.createOrder('Honest', [{ id: 'd4', qty: 1 }]);

  // Ручная блокировка одного заказа
  assert.equal((await srv.request('POST', `/api/orders/${o2}/block`, { token: admin })).status, 200);

  // Бан (регистр не важен)
  const ban = await srv.request('POST', '/api/bans', { body: { nick: 'griefer' }, token: admin });
  assert.equal(ban.status, 201);
  const ban2 = await srv.request('POST', '/api/bans', { body: { nick: 'MIXED' }, token: admin });
  assert.equal(ban2.status, 201);
  assert.equal(
    (await srv.request('POST', '/api/bans', { body: { nick: 'Griefer' }, token: admin })).status,
    409
  );

  const orders = (await srv.request('GET', '/api/orders', { token: courier })).data;
  const blocked = Object.fromEntries(orders.map((o) => [o.id, o.blocked]));
  assert.deepEqual(blocked, { [o1]: true, [o2]: true, [o3]: true, [o4]: false });

  // Забаненный не может покупать и выставлять лоты
  const buy = await srv.request('POST', '/api/orders', { body: { buyer: 'GRIEFER', items: [{ id: 'd5', qty: 1 }] } });
  assert.equal(buy.status, 403);
  const sell = await srv.request('POST', '/api/products', { body: { ...NEW_PRODUCT, seller: 'griefer' } });
  assert.equal(sell.status, 403);

  // Список банов — только админ
  assert.equal((await srv.request('GET', '/api/bans')).status, 401);
  assert.equal((await srv.request('GET', '/api/bans', { token: courier })).status, 403);
  const bans = await srv.request('GET', '/api/bans', { token: admin });
  assert.equal(bans.status, 200);
  assert.deepEqual(
    bans.data
      .map((b) => [b.nick, b.blocked_orders])
      .sort((x, y) => x[0].toLowerCase().localeCompare(y[0].toLowerCase())),
    [
      ['griefer', 1],
      ['MIXED', 2],
    ]
  );

  // Разбан снимает автоматические блокировки, ручная остаётся
  assert.equal((await srv.request('DELETE', '/api/bans/mixed', { token: admin })).status, 200);
  const after = (await srv.request('GET', '/api/orders', { token: courier })).data;
  const blockedAfter = Object.fromEntries(after.map((o) => [o.id, o.blocked]));
  assert.deepEqual(blockedAfter, { [o1]: true, [o2]: true, [o3]: false, [o4]: false });

  // Снятие ручной блокировки
  assert.equal((await srv.request('DELETE', `/api/orders/${o2}/block`, { token: admin })).status, 200);
  const unblocked = (await srv.request('GET', '/api/orders', { token: courier })).data;
  assert.equal(unblocked.find((o) => o.id === o2).blocked, false);

  assert.equal((await srv.request('DELETE', '/api/bans/nobody', { token: admin })).status, 404);
});

// ---------------------------------------------------------------- вход

test('вход: пароли и роли', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  assert.equal(
    (await srv.request('POST', '/api/auth/login', { body: { role: 'admin', password: 'wrong' } })).status,
    401
  );
  assert.equal(
    (await srv.request('POST', '/api/auth/login', { body: { role: 'admin', password: COURIER_PASSWORD } })).status,
    401,
    'курьер не может войти в админку'
  );
  assert.equal(
    (await srv.request('POST', '/api/auth/login', { body: { role: 'root', password: ADMIN_PASSWORD } })).status,
    400
  );
  assert.equal((await srv.request('GET', '/api/auth/me')).status, 401);
  assert.equal((await srv.request('GET', '/api/auth/me', { token: 'garbage' })).status, 401);

  // Админ может войти и как курьер
  const asCourier = await srv.request('POST', '/api/auth/login', {
    body: { role: 'courier', password: ADMIN_PASSWORD },
  });
  assert.equal(asCourier.status, 200);
  assert.equal(asCourier.data.role, 'admin');

  const me = await srv.request('GET', '/api/auth/me', { token: asCourier.data.token });
  assert.equal(me.data.role, 'admin');

  // Подделанный токен не проходит
  const [version, , sig] = asCourier.data.token.split('.');
  const forged = [
    version,
    Buffer.from(JSON.stringify({ r: 'admin', e: Date.now() + 1e6 })).toString('base64url'),
    sig,
  ].join('.');
  assert.equal((await srv.request('GET', '/api/auth/me', { token: forged })).status, 401);
});

test('лимит запросов считается по заголовку с IP клиента', async (t) => {
  const srv = await startServer({ CLIENT_IP_HEADER: 'CF-Connecting-IP', RATE_LIMIT_ORDERS: '1' });
  t.after(() => srv.close());

  const order = (ip) =>
    srv.request('POST', '/api/orders', {
      body: { buyer: 'Buyer', items: [{ id: 'd2', qty: 1 }] },
      headers: { 'CF-Connecting-IP': ip },
    });

  assert.equal((await order('203.0.113.10')).status, 201);
  assert.equal((await order('203.0.113.10')).status, 429, 'второй заказ с того же IP отклонён');
  assert.equal((await order('203.0.113.11')).status, 201, 'другой IP не затронут');
  assert.equal((await order('203.0.113.12')).status, 201);
  assert.equal((await order('not-an-ip')).status, 201, 'кривой заголовок не ломает подсчёт');

  // Проверка живости не расходует общий лимит
  for (let i = 0; i < 5; i++) assert.equal((await srv.request('GET', '/api/health')).status, 200);
});

test('лимит попыток входа', async (t) => {
  const srv = await startServer({ RATE_LIMIT_LOGIN: '2' });
  t.after(() => srv.close());

  assert.equal(
    (await srv.request('POST', '/api/auth/login', { body: { role: 'admin', password: 'x' } })).status,
    401
  );
  assert.equal(
    (await srv.request('POST', '/api/auth/login', { body: { role: 'admin', password: 'x' } })).status,
    401
  );
  const third = await srv.request('POST', '/api/auth/login', { body: { role: 'admin', password: ADMIN_PASSWORD } });
  assert.equal(third.status, 429);
  assert.ok(Number(third.headers.get('retry-after')) > 0);
});

// ---------------------------------------------------------------- безопасность

test('статика не отдаёт исходники и базу', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const page = await srv.request('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);

  for (const p of [
    '/server.js',
    '/package.json',
    '/package-lock.json',
    '/market.db',
    '/market.db-wal',
    '/src/config.js',
    '/.env',
    '/.git/config',
    '/node_modules/express/package.json',
  ]) {
    const res = await srv.request('GET', p);
    assert.equal(res.status, 404, `${p} не должен отдаваться`);
  }
});

test('заголовки безопасности', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const res = await srv.request('GET', '/');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('x-powered-by'), null);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);

  const framed = await startServer({ ALLOW_FRAMING: '1' });
  t.after(() => framed.close());
  const res2 = await framed.request('GET', '/');
  assert.equal(res2.headers.get('x-frame-options'), null);
  assert.doesNotMatch(res2.headers.get('content-security-policy'), /frame-ancestors/);
});

test('ошибки отдаются в JSON и не раскрывают стек', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());

  const badJson = await srv.request('POST', '/api/products', { body: '{bad json' });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.data.error, 'Некорректный JSON в запросе');
  assert.doesNotMatch(badJson.text, /at Object/);

  const unknownApi = await srv.request('GET', '/api/nope');
  assert.equal(unknownApi.status, 404);
  assert.equal(typeof unknownApi.data.error, 'string');

  const unknownPage = await srv.request('GET', '/nope.html');
  assert.equal(unknownPage.status, 404);
  assert.match(unknownPage.text, /404/);
});

test('старые базы обновляются без потери данных', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deepslate-legacy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'legacy.db');

  // Схема из первой версии сервера
  const Database = require('better-sqlite3');
  const legacy = new Database(dbPath);
  legacy.exec(`
    CREATE TABLE products (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, cat TEXT NOT NULL, price INTEGER NOT NULL,
      qty INTEGER NOT NULL DEFAULT 1, seller TEXT NOT NULL, coords TEXT NOT NULL,
      rarity TEXT NOT NULL DEFAULT 'common', icon TEXT, own INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE orders (
      id TEXT PRIMARY KEY, buyer TEXT NOT NULL, total INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'new', items TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE bans (nick TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    CREATE TABLE blocked (order_id TEXT PRIMARY KEY);
  `);
  legacy
    .prepare('INSERT INTO products (id,name,cat,price,qty,seller,coords) VALUES (?,?,?,?,?,?,?)')
    .run('old1', 'Старый лот', 'block', 5, 2, 'Old', 'X:0 Y:0 Z:0');
  legacy
    .prepare('INSERT INTO orders (id,buyer,total,items,created_at) VALUES (?,?,?,?,?)')
    .run('oldOrder', 'Griefer', 5, JSON.stringify([{ id: 'old1', qty: 1 }]), 1000);
  legacy.prepare('INSERT INTO bans (nick, created_at) VALUES (?, ?)').run('Griefer', 1);
  legacy.prepare('INSERT INTO bans (nick, created_at) VALUES (?, ?)').run('griefer', 2);
  legacy.prepare('INSERT INTO blocked (order_id) VALUES (?)').run('oldOrder');
  legacy.close();

  const config = loadConfig({
    DB_PATH: dbPath,
    ADMIN_PASSWORD,
    COURIER_PASSWORD,
    SESSION_SECRET: 's',
    LOG_REQUESTS: '0',
  });
  const log = console.log;
  console.log = () => {};
  let db;
  try {
    db = openDb(config);
  } finally {
    console.log = log;
  }
  const store = require('../src/store').createStore(db);
  t.after(() => db.close());

  assert.equal(store.products.list().length, 1, 'товары сохранились');
  assert.equal(store.bans.list().length, 1, 'дубликаты ников по регистру схлопнулись');
  assert.equal(store.bans.isBanned('GRIEFER'), true);
  assert.equal(store.orders.get('oldOrder').blocked, true);
  assert.equal(store.orders.get('oldOrder').items[0].qty, 1);
});
