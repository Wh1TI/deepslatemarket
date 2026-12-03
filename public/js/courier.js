// DEEPSLATE COURIER — панель курьера: вход, список заказов, смена статусов.

import {
  api,
  toast,
  loadMeta,
  guard,
  logout,
  setAuthLostHandler,
  installImgFallback,
  poll,
  orderCard,
} from './common.js';

const $ = (selector) => document.querySelector(selector);

const state = { tab: 'new', orders: [], json: '' };
const ACTION_MESSAGES = {
  take: 'Заказ взят в доставку',
  done: 'Заказ доставлен',
  release: 'Заказ возвращён в новые',
};

// ---------- Отрисовка ----------

function renderTabs() {
  const counts = { new: 0, taken: 0, done: 0, all: state.orders.length };
  for (const order of state.orders) {
    if (counts[order.status] !== undefined) counts[order.status] += 1;
  }
  for (const key of Object.keys(counts)) $(`#c-${key}`).textContent = counts[key];
  document.querySelectorAll('#tabs .tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.st === state.tab);
  });
}

function renderOrders() {
  const list = state.tab === 'all' ? state.orders : state.orders.filter((o) => o.status === state.tab);
  $('#orders').innerHTML = list.length
    ? list.map((order) => orderCard(order)).join('')
    : '<div class="empty">Заказов в этой категории нет</div>';
}

function render() {
  renderTabs();
  renderOrders();
}

function reset() {
  state.orders = [];
  state.json = '';
  render();
}

// ---------- Данные ----------

async function load(force = false) {
  if (!force && document.visibilityState !== 'visible') return;
  const orders = (await api('/api/orders', { auth: true })).filter((o) => !o.blocked);
  const json = JSON.stringify(orders);
  if (json === state.json && !force) return;
  state.json = json;
  state.orders = orders;
  render();
}

async function reload() {
  try {
    await load(true);
  } catch (e) {
    if (e.status !== 401 && e.status !== 403) toast(e.message, 'err');
  }
}

async function act(id, action) {
  try {
    await api(`/api/orders/${encodeURIComponent(id)}/${action}`, { method: 'POST', auth: true });
    toast(ACTION_MESSAGES[action] || 'Готово', 'ok');
  } catch (e) {
    toast(e.message, 'err');
  }
  await reload();
}

// ---------- События ----------

function bind() {
  $('#tabs').addEventListener('click', (event) => {
    const tab = event.target.closest('.tab');
    if (!tab) return;
    state.tab = tab.dataset.st;
    render();
  });

  $('#orders').addEventListener('click', (event) => {
    const button = event.target.closest('[data-act]');
    if (button) act(button.dataset.id, button.dataset.act);
  });

  $('#logout-btn').addEventListener('click', async () => {
    logout();
    reset();
    try {
      await guard('courier');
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
  guard('courier')
    .then(enter)
    .catch((e) => toast(e.message, 'err'))
    .finally(() => {
      reauthing = false;
    });
});

installImgFallback();
bind();
guard('courier')
  .then(enter)
  .catch((e) => toast(e.message, 'err'));
