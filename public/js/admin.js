// DEEPSLATE ADMIN — админ-панель: заказы, товары, баны.

import {
  api,
  esc,
  fmt,
  fmtDate,
  toast,
  meta,
  loadMeta,
  catIcon,
  catLabel,
  diamond,
  safeIcon,
  statusLabel,
  guard,
  logout,
  setAuthLostHandler,
  installImgFallback,
  confirmDialog,
  poll,
  orderCard,
} from './common.js';

const $ = (selector) => document.querySelector(selector);

const state = {
  tab: 'orders',
  orders: [],
  products: [],
  bans: [],
  json: { orders: '', products: '', bans: '' },
  orderSearch: '',
  orderStatus: 'all',
  prodSearch: '',
  editId: null,
};

const STATUS_MESSAGES = {
  take: 'Заказ взят в доставку',
  done: 'Заказ доставлен',
  release: 'Заказ возвращён в новые',
};

// ---------- Отрисовка ----------

function renderStats() {
  const counts = { new: 0, taken: 0, done: 0 };
  let sum = 0;
  for (const order of state.orders) {
    if (counts[order.status] !== undefined) counts[order.status] += 1;
    sum += Number(order.total) || 0;
  }
  $('#stats').innerHTML = `
    <div class="stat"><div class="label">Новые</div><div class="value">${counts.new}</div></div>
    <div class="stat"><div class="label">В доставке</div><div class="value">${counts.taken}</div></div>
    <div class="stat"><div class="label">Доставлено</div><div class="value">${counts.done}</div></div>
    <div class="stat"><div class="label">Сумма заказов</div><div class="value gold"><img src="${esc(diamond())}" alt="">${fmt(sum)}</div></div>`;
}

function renderTabs() {
  $('#n-orders').textContent = state.orders.length;
  $('#n-products').textContent = state.products.length;
  $('#n-bans').textContent = state.bans.length;
  document.querySelectorAll('#tabs .tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === state.tab);
  });
  for (const name of ['orders', 'products', 'bans']) {
    $(`#panel-${name}`).hidden = name !== state.tab;
  }
}

function renderOrders() {
  const banned = new Set(state.bans.map((b) => String(b.nick).toLowerCase()));
  let list = state.orders;

  const query = state.orderSearch.trim().toLowerCase();
  if (query) list = list.filter((o) => String(o.buyer).toLowerCase().includes(query));
  if (state.orderStatus !== 'all') list = list.filter((o) => o.status === state.orderStatus);

  $('#orders').innerHTML = list.length
    ? list.map((order) => orderCard(order, { admin: true, banned: banned.has(String(order.buyer).toLowerCase()) })).join('')
    : '<div class="empty">Заказов нет</div>';
}

function renderProducts() {
  let list = state.products;
  const query = state.prodSearch.trim().toLowerCase();
  if (query) list = list.filter((p) => `${p.name} ${p.seller}`.toLowerCase().includes(query));

  $('#products').innerHTML = list.length
    ? list
        .map(
          (p) => `
        <div class="prod">
          <div class="ico"><img src="${esc(safeIcon(p.icon, catIcon(p.cat)))}" alt=""></div>
          <div class="pname">${esc(p.name)}</div>
          <div class="pmeta">${esc(catLabel(p.cat))} · ${esc(p.seller)} · кол-во ${Number(p.qty) || 0}</div>
          <div class="pprice">${fmt(p.price)} алм.</div>
          <div class="actions">
            <button class="btn sm" data-edit="${esc(p.id)}" type="button">Изменить</button>
            <button class="btn danger sm" data-del="${esc(p.id)}" type="button">Удалить</button>
          </div>
        </div>`
        )
        .join('')
    : '<div class="empty">Товаров нет</div>';
}

function renderBans() {
  $('#bans').innerHTML = state.bans.length
    ? state.bans
        .map(
          (b) => `
        <div class="ban">
          <span class="nick">${esc(b.nick)}</span>
          <span class="date">${esc(fmtDate(b.created_at))} · заблокировано заказов: ${Number(b.blocked_orders) || 0}</span>
          <button class="btn green sm" data-unban="${esc(b.nick)}" type="button">Разбанить</button>
        </div>`
        )
        .join('')
    : '<div class="empty">Забаненных нет</div>';
}

function render() {
  renderStats();
  renderTabs();
  renderOrders();
  renderProducts();
  renderBans();
}

function reset() {
  state.orders = [];
  state.products = [];
  state.bans = [];
  state.json = { orders: '', products: '', bans: '' };
  render();
}

function fillSelects() {
  $('#pf-cat').innerHTML = meta.categories
    .map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`)
    .join('');
  $('#pf-rarity').innerHTML = meta.rarities
    .map((r) => `<option value="${esc(r.id)}">${esc(r.label)}</option>`)
    .join('');
}

// ---------- Данные ----------

async function load(force = false) {
  if (!force && document.visibilityState !== 'visible') return;
  const [orders, products, bans] = await Promise.all([
    api('/api/orders', { auth: true }),
    api('/api/products'),
    api('/api/bans', { auth: true }),
  ]);
  const json = { orders: JSON.stringify(orders), products: JSON.stringify(products), bans: JSON.stringify(bans) };
  const changed = ['orders', 'products', 'bans'].filter((key) => json[key] !== state.json[key]);
  if (!force && !changed.length) return;

  if (changed.includes('orders')) state.orders = orders;
  if (changed.includes('products')) state.products = products;
  if (changed.includes('bans')) state.bans = bans;
  state.json = json;
  render();
}

async function reload() {
  try {
    await load(true);
  } catch (e) {
    if (e.status !== 401 && e.status !== 403) toast(e.message, 'err');
  }
}

/** Выполняет действие, показывает результат и обновляет данные. */
async function run(action, okMessage) {
  try {
    await action();
    if (okMessage) toast(okMessage, 'ok');
  } catch (e) {
    toast(e.message, 'err');
  }
  await reload();
}

// ---------- Товары: модальное окно ----------

function openProdModal(lot) {
  state.editId = lot ? lot.id : null;
  $('#prod-modal-title').textContent = lot ? 'Редактировать товар' : 'Новый товар';
  $('#pf-name').value = lot ? lot.name : '';
  $('#pf-cat').value = lot ? lot.cat : meta.categories[0].id;
  $('#pf-price').value = lot ? lot.price : 10;
  $('#pf-seller').value = lot ? lot.seller : '';
  $('#pf-coords').value = lot ? lot.coords : '';
  $('#pf-qty').value = lot ? lot.qty : 1;
  $('#pf-rarity').value = lot ? lot.rarity : 'common';
  $('#pf-icon').value = lot ? lot.icon || '' : '';
  $('#modal-overlay').classList.add('open');
  $('#prod-modal').classList.add('open');
  $('#pf-name').focus();
}

function closeProdModal() {
  $('#modal-overlay').classList.remove('open');
  $('#prod-modal').classList.remove('open');
}

async function saveProd() {
  const data = {
    name: $('#pf-name').value.trim(),
    cat: $('#pf-cat').value,
    price: Number.parseInt($('#pf-price').value, 10),
    seller: $('#pf-seller').value.trim(),
    coords: $('#pf-coords').value.trim(),
    qty: Number.parseInt($('#pf-qty').value, 10),
    rarity: $('#pf-rarity').value,
    icon: $('#pf-icon').value.trim(),
  };

  let error = null;
  if (!data.name) error = 'Введите название';
  else if (!Number.isInteger(data.price) || data.price < 1) error = 'Цена — целое число от 1';
  else if (!Number.isInteger(data.qty) || data.qty < 0) error = 'Количество — целое число от 0';
  else if (!data.seller) error = 'Введите продавца';
  else if (!data.coords) error = 'Введите координаты';
  if (error) {
    toast(error, 'err');
    return;
  }

  const button = $('#save-prod');
  button.disabled = true;
  try {
    if (state.editId) {
      await api(`/api/products/${encodeURIComponent(state.editId)}`, { method: 'PUT', body: data });
    } else {
      await api('/api/products', { method: 'POST', body: data });
    }
    toast('Сохранено', 'ok');
    closeProdModal();
  } catch (e) {
    toast(e.message, 'err');
  } finally {
    button.disabled = false;
  }
  await reload();
}

// ---------- Экспорт ----------

/** Значение ячейки CSV; строки, начинающиеся с «=», «+», «-», «@», нейтрализуются. */
function csvCell(value) {
  const text = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

function exportCsv() {
  if (!state.orders.length) {
    toast('Заказов нет', 'err');
    return;
  }
  const rows = [['ID', 'Дата', 'Покупатель', 'Статус', 'Товары', 'Сумма', 'Продавцы/координаты']];
  for (const order of state.orders) {
    rows.push([
      order.id,
      fmtDate(order.created_at),
      order.buyer,
      statusLabel(order.status),
      order.items.map((i) => `${i.name} x${i.qty}`).join('; '),
      order.total,
      [...new Set(order.items.map((i) => `${i.seller} (${i.coords})`))].join('; '),
    ]);
  }
  const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `orders_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast('CSV выгружен', 'ok');
}

// ---------- События ----------

function bind() {
  $('#tabs').addEventListener('click', (event) => {
    const tab = event.target.closest('.tab');
    if (!tab) return;
    state.tab = tab.dataset.tab;
    renderTabs();
  });

  // --- заказы ---
  $('#order-search').addEventListener('input', (event) => {
    state.orderSearch = event.target.value;
    renderOrders();
  });
  $('#order-status').addEventListener('change', (event) => {
    state.orderStatus = event.target.value;
    renderOrders();
  });
  $('#export-orders').addEventListener('click', exportCsv);

  $('#clear-done').addEventListener('click', async () => {
    const done = state.orders.filter((o) => o.status === 'done').length;
    if (!done) {
      toast('Завершённых заказов нет', 'err');
      return;
    }
    const confirmed = await confirmDialog({
      title: 'Удалить завершённые заказы?',
      text: `Будет удалено заказов: ${done}.`,
      okText: 'Удалить',
      danger: true,
    });
    if (!confirmed) return;
    await run(() => api('/api/orders?scope=done', { method: 'DELETE', auth: true }), 'Завершённые заказы удалены');
  });

  $('#clear-orders').addEventListener('click', async () => {
    if (!state.orders.length) {
      toast('Заказов нет', 'err');
      return;
    }
    const confirmed = await confirmDialog({
      title: 'Удалить ВСЕ заказы?',
      text: 'История заказов будет очищена. Товары из недоставленных заказов вернутся на склад.',
      okText: 'Удалить всё',
      danger: true,
    });
    if (!confirmed) return;
    await run(() => api('/api/orders?scope=all', { method: 'DELETE', auth: true }), 'Все заказы удалены');
  });

  $('#orders').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-act]');
    if (!button) return;
    const { act, id, nick } = button.dataset;
    const url = `/api/orders/${encodeURIComponent(id)}`;

    if (act === 'delete') {
      const confirmed = await confirmDialog({
        title: 'Удалить заказ?',
        text: 'Если заказ не доставлен, товары вернутся на склад.',
        okText: 'Удалить',
        danger: true,
      });
      if (!confirmed) return;
      await run(() => api(url, { method: 'DELETE', auth: true }), 'Заказ удалён');
    } else if (act === 'block') {
      await run(() => api(`${url}/block`, { method: 'POST', auth: true }), 'Заказ заблокирован');
    } else if (act === 'unblock') {
      await run(() => api(`${url}/block`, { method: 'DELETE', auth: true }), 'Заказ разблокирован');
    } else if (act === 'ban') {
      const confirmed = await confirmDialog({
        title: `Забанить ${nick}?`,
        text: 'Все его заказы будут заблокированы, он не сможет покупать и выставлять лоты.',
        okText: 'Забанить',
        danger: true,
      });
      if (!confirmed) return;
      await run(() => api('/api/bans', { method: 'POST', body: { nick }, auth: true }), `Забанен: ${nick}`);
    } else {
      await run(() => api(`${url}/${act}`, { method: 'POST', auth: true }), STATUS_MESSAGES[act] || 'Готово');
    }
  });

  // --- товары ---
  $('#prod-search').addEventListener('input', (event) => {
    state.prodSearch = event.target.value;
    renderProducts();
  });
  $('#add-product').addEventListener('click', () => openProdModal(null));
  $('#close-prod-modal').addEventListener('click', closeProdModal);
  $('#cancel-prod-modal').addEventListener('click', closeProdModal);
  $('#modal-overlay').addEventListener('click', closeProdModal);
  $('#save-prod').addEventListener('click', saveProd);

  $('#products').addEventListener('click', async (event) => {
    const edit = event.target.closest('[data-edit]');
    const del = event.target.closest('[data-del]');
    if (edit) {
      openProdModal(state.products.find((p) => p.id === edit.dataset.edit));
      return;
    }
    if (!del) return;
    const lot = state.products.find((p) => p.id === del.dataset.del);
    if (!lot) return;
    const confirmed = await confirmDialog({
      title: 'Удалить товар?',
      text: `«${lot.name}» будет удалён безвозвратно.`,
      okText: 'Удалить',
      danger: true,
    });
    if (!confirmed) return;
    await run(
      () => api(`/api/products/${encodeURIComponent(lot.id)}`, { method: 'DELETE', auth: true }),
      'Товар удалён'
    );
  });

  // --- баны ---
  const addBan = async () => {
    const nick = $('#ban-input').value.trim();
    if (!nick) {
      toast('Введите ник', 'err');
      return;
    }
    await run(() => api('/api/bans', { method: 'POST', body: { nick }, auth: true }), `Забанен: ${nick}`);
    $('#ban-input').value = '';
  };
  $('#add-ban').addEventListener('click', addBan);
  $('#ban-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') addBan();
  });

  $('#bans').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-unban]');
    if (!button) return;
    const nick = button.dataset.unban;
    const confirmed = await confirmDialog({
      title: `Разбанить ${nick}?`,
      text: 'Блокировки, поставленные из-за бана, будут сняты.',
      okText: 'Разбанить',
    });
    if (!confirmed) return;
    await run(() => api(`/api/bans/${encodeURIComponent(nick)}`, { method: 'DELETE', auth: true }), `Разбанен: ${nick}`);
  });

  // --- общее ---
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeProdModal();
  });

  $('#logout-btn').addEventListener('click', async () => {
    logout();
    reset();
    try {
      await guard('admin');
      await enter();
    } catch (e) {
      toast(e.message, 'err');
    }
  });
}

// ---------- Запуск ----------

let polling = false;

async function enter() {
  try {
    await loadMeta();
    fillSelects();
  } catch (e) {
    toast(e.message, 'err');
  }
  if (!polling) {
    polling = true;
    poll(() => load(false), 10_000);
  }
  await reload();
}

let reauthing = false;
setAuthLostHandler(() => {
  if (reauthing) return;
  reauthing = true;
  reset();
  guard('admin')
    .then(enter)
    .catch((e) => toast(e.message, 'err'))
    .finally(() => {
      reauthing = false;
    });
});

installImgFallback();
bind();
guard('admin')
  .then(enter)
  .catch((e) => toast(e.message, 'err'));
