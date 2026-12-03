// Сквозной сценарий в реальном браузере: витрина → заказ → курьер → админ.
//
// Запуск (Playwright не входит в зависимости проекта):
//   npm i --no-save playwright && npx playwright install chromium
//   node test/e2e.js
//   SHOTS_DIR=test/shots node test/e2e.js   — с сохранением скриншотов
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
// Скриншоты сохраняются, только если задана папка SHOTS_DIR.
const SHOTS = process.env.SHOTS_DIR || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const { loadConfig } = require(path.join(ROOT, 'src/config'));
const { openDb } = require(path.join(ROOT, 'src/db'));
const { createApp } = require(path.join(ROOT, 'src/app'));
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Не найден Playwright. Установите его: npm i --no-save playwright && npx playwright install chromium');
  process.exit(2);
}

const failures = [];
const check = (cond, msg) => {
  console.log(`${cond ? '  ok  ' : ' FAIL '} ${msg}`);
  if (!cond) failures.push(msg);
};

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-e2e-'));
  const config = loadConfig({
    PORT: '0',
    DB_PATH: path.join(dir, 'e2e.db'),
    ADMIN_PASSWORD: 'admin123',
    COURIER_PASSWORD: 'courier123',
    SESSION_SECRET: 'e2e-secret',
    LOG_REQUESTS: '0',
  });
  const db = openDb(config);
  const app = createApp({ db, config });
  const server = await new Promise((r) => {
    const s = app.listen(0, '127.0.0.1', () => r(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();

  const problems = [];
  const dialogs = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`[console.${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
  page.on('dialog', async (d) => {
    dialogs.push(d.message());
    await d.dismiss();
  });
  page.on('requestfailed', (req) => {
    if (req.url().startsWith(base)) problems.push(`[requestfailed] ${req.url()} ${req.failure()?.errorText}`);
  });

  const shot = (name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: true }) : null);
  const toastText = async () => (await page.locator('#toasts .toast').last().textContent().catch(() => '')) || '';

  // ================= ВИТРИНА =================
  console.log('\n== Витрина ==');
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#grid .lot');
  check((await page.locator('#grid .lot').count()) === 6, 'загрузились 6 демо-товаров');
  check((await page.locator('#filters .chip').count()) === 9, '9 чипов категорий (Все + 8)');
  check((await page.locator('#grid .lot:first-child .name').textContent()) === 'Алмазная кирка', 'первый лот — Алмазная кирка');
  check((await page.locator('#grid .lot:first-child .stock').textContent()).includes('в наличии 1'), 'показан остаток');
  await shot('01-market');

  // поиск и фильтр
  await page.fill('#search', 'незерит');
  check((await page.locator('#grid .lot').count()) === 1, 'поиск по названию нашёл 1 лот');
  await page.fill('#search', 'herobrine');
  check((await page.locator('#grid .lot').count()) === 1, 'поиск по продавцу нашёл 1 лот');
  await page.fill('#search', '');
  await page.click('#filters .chip[data-cat="food"]');
  check((await page.locator('#grid .lot').count()) === 1, 'фильтр «Еда» показывает 1 лот');
  await page.click('#filters .chip[data-cat="all"]');

  // сортировка
  await page.selectOption('#sort-select', 'price-asc');
  const nums = await page.$$eval('#grid .lot .price', (els) =>
    els.map((e) => {
      const text = Array.from(e.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent.trim())
        .find((t) => /^\d/.test(t));
      return Number(text);
    })
  );
  check(nums.every((n, i) => i === 0 || nums[i - 1] <= n), `сортировка по цене ↑ (${nums.join(',')})`);
  await page.selectOption('#sort-select', 'default');

  // создание лота
  await page.click('#open-create-btn');
  await page.waitForSelector('#create-modal.open');
  await page.fill('#f-name', 'Тестовый лот');
  await page.fill('#f-qty', '4');
  await page.fill('#f-price', '12');
  await page.fill('#f-seller', 'Tester');
  await page.fill('#f-coords', 'X:1 Y:2 Z:3');
  await page.selectOption('#f-cat', 'gear');
  await page.selectOption('#f-rarity', 'epic');
  await shot('02-market-modal');
  await page.click('#submit-lot-btn');
  await page.waitForFunction(() => document.querySelectorAll('#grid .lot').length === 7);
  check((await page.locator('#grid .lot:first-child .name').textContent()) === 'Тестовый лот', 'новый лот появился первым');
  check((await page.locator('#grid .lot:first-child .own-tag').count()) === 1, 'у своего лота есть метка «МОЙ»');
  check((await page.locator('#grid .lot:first-child [data-edit]').count()) === 1, 'у своего лота есть кнопка редактирования');

  // редактирование своего лота
  await page.click('#grid .lot:first-child [data-edit]');
  await page.waitForSelector('#create-modal.open');
  check((await page.inputValue('#f-name')) === 'Тестовый лот', 'форма заполнена данными лота');
  await page.fill('#f-name', 'Тестовый лот 2');
  await page.click('#submit-lot-btn');
  await page.waitForFunction(() => document.querySelector('#grid .lot:first-child .name')?.textContent === 'Тестовый лот 2');
  check(true, 'лот отредактирован');

  // попытка XSS: имя с тегами и иконка с javascript:
  await page.click('#open-create-btn');
  await page.fill('#f-name', '<img src=x onerror="window.__xss=1">');
  await page.fill('#f-qty', '1');
  await page.fill('#f-price', '1');
  await page.fill('#f-seller', 'XSSer');
  await page.fill('#f-coords', 'X:0 Y:0 Z:0');
  await page.fill('#f-icon-url', 'javascript:window.__xss=2');
  await page.click('#submit-lot-btn');
  await page.waitForTimeout(400);
  check((await toastText()).includes('https://'), `сервер отклонил javascript:-иконку: «${await toastText()}»`);
  await page.fill('#f-icon-url', '');
  await page.click('#submit-lot-btn');
  await page.waitForFunction(() => document.querySelectorAll('#grid .lot').length === 8);
  const xssName = await page.locator('#grid .lot:first-child .name').textContent();
  check(xssName.includes('<img src=x'), 'имя с тегами показано как текст');
  check((await page.locator('#grid .lot:first-child .name img').count()) === 0, 'HTML не превратился в элементы');
  check((await page.evaluate(() => window.__xss)) === undefined, 'XSS не выполнился');

  // корзина
  const pickLot = async (name) => {
    const lot = page.locator('#grid .lot').filter({ has: page.locator('.name', { hasText: name }) }).first();
    await lot.locator('[data-add]').click();
  };
  await pickLot('Блок незерита');
  await pickLot('Блок незерита');
  await pickLot('Алмазная кирка');
  check((await page.locator('#cart-count').textContent()) === '3', 'в корзине 3 товара');
  const addBtn = page.locator('#grid .lot').filter({ has: page.locator('.name', { hasText: 'Алмазная кирка' }) }).locator('[data-add]');
  check((await addBtn.count()) === 0, 'кнопка «В корзину» пропала, когда всё на складе уже в корзине');

  await page.click('#open-cart-btn');
  await page.waitForSelector('#cart.open');
  await page.fill('#buyer-nick', 'Buyer_01');
  await shot('03-market-cart');
  check((await page.locator('#cart-total').textContent()).includes('79'), 'итого 32×2 + 15 = 79');
  await page.click('#checkout-btn');
  await page.waitForFunction(() => document.querySelector('#cart-count')?.textContent === '0');
  check((await toastText()).includes('79'), `заказ оформлен: «${await toastText()}»`);
  check((await page.locator('#grid .lot').filter({ has: page.locator('.name', { hasText: 'Блок незерита' }) }).locator('.stock').textContent()).includes('в наличии 6'), 'остаток незерита уменьшился с 8 до 6');
  check((await page.locator('#grid .lot').filter({ has: page.locator('.name', { hasText: 'Алмазная кирка' }) }).locator('.stock').textContent()).includes('нет в наличии'), 'кирка закончилась');

  // корзина переживает перезагрузку
  await pickLot('Золотое яблоко');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#grid .lot');
  check((await page.locator('#cart-count').textContent()) === '1', 'корзина сохранилась после перезагрузки');
  check((await page.inputValue('#buyer-nick')) === 'Buyer_01', 'ник покупателя сохранился');

  // ================= КУРЬЕР =================
  console.log('\n== Курьер ==');
  await page.goto(base + '/courier.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#login:not([hidden])');
  check(await page.isHidden('#app'), 'без входа панель скрыта');
  check((await page.locator('#orders .order').count()) === 0, 'заказы не отданы без входа');
  await shot('04-courier-login');

  await page.fill('#login-pass', 'wrong');
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(() => document.querySelector('#login-err')?.textContent.length > 0);
  check((await page.locator('#login-err').textContent()) === 'Неверный пароль', 'неверный пароль отклонён');

  await page.fill('#login-pass', 'courier123');
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app:not([hidden])');
  await page.waitForSelector('#orders .order');
  check((await page.locator('#orders .order').count()) === 1, 'курьер видит заказ');
  check((await page.locator('#orders .order .buyer b').first().textContent()) === 'Buyer_01', 'ник покупателя в карточке');
  check((await page.locator('#c-new').textContent()) === '1', 'счётчик «Новые» = 1');
  await shot('05-courier-orders');

  await page.click('#orders [data-act="take"]');
  await page.waitForFunction(() => document.querySelector('#c-taken')?.textContent === '1');
  check(true, 'заказ взят в доставку');
  await page.click('#tabs [data-st="taken"]');
  check((await page.locator('#orders .order .status').first().textContent()) === 'В ДОСТАВКЕ', 'статус «В ДОСТАВКЕ»');
  await page.click('#orders [data-act="done"]');
  await page.waitForFunction(() => document.querySelector('#c-done')?.textContent === '1');
  await page.click('#tabs [data-st="done"]');
  check((await page.locator('#orders .order .status').first().textContent()) === 'ДОСТАВЛЕНО', 'статус «ДОСТАВЛЕНО»');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#app:not([hidden])');
  check(true, 'сессия курьера сохранилась после перезагрузки');

  // ================= АДМИН =================
  console.log('\n== Админ ==');
  await page.goto(base + '/admin.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#login:not([hidden])');
  await page.fill('#login-pass', 'courier123');
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(() => document.querySelector('#login-err')?.textContent.length > 0);
  check((await page.locator('#login-err').textContent()) === 'Неверный пароль', 'курьер не может войти в админку');

  await page.fill('#login-pass', 'admin123');
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app:not([hidden])');
  await page.waitForSelector('#orders .order');
  check((await page.locator('#stats .stat').count()) === 4, '4 карточки статистики');
  check((await page.locator('#n-orders').textContent()) === '1', '1 заказ');
  check((await page.locator('#n-products').textContent()) === '8', '8 товаров');
  await shot('06-admin-orders');

  // бан покупателя через карточку заказа
  await page.click('#orders [data-act="ban"]');
  await page.waitForSelector('.confirm-modal.open');
  await shot('07-admin-confirm');
  await page.click('.confirm-modal [data-confirm="yes"]');
  await page.waitForFunction(() => document.querySelector('#n-bans')?.textContent === '1');
  check((await page.locator('#orders .order .flag.ban').count()) === 1, 'заказ помечен [ЗАБАНЕН]');
  check((await page.locator('#orders .order .flag.block').count()) === 1, 'заказ заблокирован');

  // вкладка товаров
  await page.click('#tabs [data-tab="products"]');
  check((await page.locator('#products .prod').count()) === 8, 'список товаров');
  await page.fill('#prod-search', 'тестовый');
  check((await page.locator('#products .prod').count()) === 1, 'поиск по товарам нашёл 1 лот');
  await page.fill('#prod-search', '');
  await shot('08-admin-products');

  // добавление товара
  await page.click('#add-product');
  await page.waitForSelector('#prod-modal.open');
  await page.fill('#pf-name', 'Админский лот');
  await page.fill('#pf-price', '5');
  await page.fill('#pf-seller', 'Admin');
  await page.fill('#pf-coords', 'X:9 Y:9 Z:9');
  await page.fill('#pf-qty', '10');
  await page.click('#save-prod');
  await page.waitForFunction(() => document.querySelector('#n-products')?.textContent === '9');
  check(true, 'товар добавлен через админку');

  // вкладка банов
  await page.click('#tabs [data-tab="bans"]');
  check((await page.locator('#bans .ban .nick').textContent()) === 'Buyer_01', 'список банов');
  await shot('09-admin-bans');

  // экспорт CSV
  await page.click('#tabs [data-tab="orders"]');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-orders')]);
  const csvPath = path.join(dir, 'orders.csv');
  await download.saveAs(csvPath);
  const csv = fs.readFileSync(csvPath, 'utf8');
  check(csv.includes('Buyer_01') && csv.includes('Блок незерита x2'), 'CSV содержит заказ');

  // разбан
  await page.click('#tabs [data-tab="bans"]');
  await page.click('#bans [data-unban]');
  await page.waitForSelector('.confirm-modal.open');
  await page.click('.confirm-modal [data-confirm="yes"]');
  await page.waitForFunction(() => document.querySelector('#n-bans')?.textContent === '0');
  check(true, 'разбан выполнен');

  // курьер больше не видит заблокированный заказ — проверим после нового заказа
  await page.click('#logout-btn');
  await page.waitForSelector('#login:not([hidden])');
  check(await page.isHidden('#app'), 'выход из админки');

  // ================= МОБИЛЬНЫЙ ВИД =================
  console.log('\n== Мобильный вид ==');
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await mobile.newPage();
  await mp.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await mp.waitForSelector('#grid .lot');
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 0, `нет горизонтальной прокрутки (переполнение ${overflow}px)`);
  if (SHOTS) await mp.screenshot({ path: path.join(SHOTS, '10-mobile-market.png') });
  await mobile.close();

  // ================= ИТОГ =================
  console.log('\n== Проблемы в консоли браузера ==');
  const relevant = problems.filter((p) => !/fonts\.g|raw\.githubusercontent|favicon|ERR_/i.test(p) || /pageerror|console\.error/.test(p));
  if (!relevant.length) console.log('  (нет)');
  for (const p of [...new Set(relevant)]) console.log('  ' + p);
  check(dialogs.length === 0, `не было alert/confirm диалогов (${dialogs.length})`);

  await browser.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });

  console.log(`\nИтог: ${failures.length ? 'ЕСТЬ ОШИБКИ (' + failures.length + ')' : 'все проверки пройдены'}`);
  for (const f of failures) console.log('  - ' + f);
  process.exit(failures.length ? 1 : 0);
})().catch((e) => {
  console.error('Сценарий упал:', e);
  process.exit(2);
});
