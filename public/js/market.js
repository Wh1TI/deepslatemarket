// DEEPSLATE MARKET — витрина: каталог, корзина, свои лоты, оформление заказа.

import {
  api,
  esc,
  fmt,
  toast,
  meta,
  loadMeta,
  catIcon,
  diamond,
  safeIcon,
  local as storage,
  installImgFallback,
  confirmDialog,
  poll,
} from './common.js';

const CART_KEY = 'deepslate_cart_v1';
const NICK_KEY = 'deepslate_buyer_nick_v1';
const SELLER_KEY = 'deepslate_seller_nick_v1';
const RARITY_IDS = new Set(['common', 'uncommon', 'rare', 'epic', 'legendary']);

const $ = (selector) => document.querySelector(selector);

const state = {
  cat: 'all',
  search: '',
  sort: 'default',
  lots: [],
  lotsJson: '',
  cart: readCart(),
  icon: '',
  editId: null,
};

// ---------- Корзина ----------

function readCart() {
  try {
    const raw = JSON.parse(storage.getItem(CART_KEY) || '{}');
    const cart = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [id, qty] of Object.entries(raw)) {
        if (typeof id === 'string' && Number.isInteger(qty) && qty > 0) cart[id] = qty;
      }
    }
    return cart;
  } catch {
    return {};
  }
}

function saveCart() {
  storage.setItem(CART_KEY, JSON.stringify(state.cart));
}

/** Убирает из корзины то, чего уже нет, и не даёт положить больше, чем на складе. */
function clampCart() {
  const byId = new Map(state.lots.map((lot) => [lot.id, lot]));
  let changed = false;
  for (const [id, qty] of Object.entries(state.cart)) {
    const max = byId.has(id) ? byId.get(id).qty : 0;
    if (max <= 0) {
      delete state.cart[id];
      changed = true;
    } else if (qty > max) {
      state.cart[id] = max;
      changed = true;
    }
  }
  if (changed) saveCart();
}

function cartEntries() {
  const byId = new Map(state.lots.map((lot) => [lot.id, lot]));
  return Object.entries(state.cart)
    .map(([id, qty]) => (byId.has(id) ? { lot: byId.get(id), qty } : null))
    .filter(Boolean);
}

function changeQty(id, delta) {
  const lot = state.lots.find((l) => l.id === id);
  if (!lot) return;
  const next = (state.cart[id] || 0) + delta;
  if (next <= 0) delete state.cart[id];
  else if (next <= lot.qty) state.cart[id] = next;
  else toast('Больше нет в наличии', 'err');
  saveCart();
  renderCart();
  renderGrid();
}

function addToCart(id) {
  const lot = state.lots.find((l) => l.id === id);
  if (!lot) return;
  if ((state.cart[id] || 0) >= lot.qty) {
    toast('Больше нет в наличии', 'err');
    return;
  }
  state.cart[id] = (state.cart[id] || 0) + 1;
  saveCart();
  renderCart();
  renderGrid();
  toast('Добавлено в корзину');
}

// ---------- Отрисовка ----------

function renderFilters() {
  const counts = new Map();
  for (const lot of state.lots) counts.set(lot.cat, (counts.get(lot.cat) || 0) + 1);

  const all = [
    { id: 'all', label: 'Все товары', icon: meta.texturesBase + '/block/crafting_table_front.png' },
    ...meta.categories,
  ];
  $('#filters').innerHTML = all
    .map((c) => {
      const n = c.id === 'all' ? state.lots.length : counts.get(c.id) || 0;
      const active = state.cat === c.id;
      return (
        `<button class="chip${active ? ' active' : ''}" data-cat="${esc(c.id)}" type="button" aria-pressed="${active}">` +
        `<img src="${esc(c.icon)}" alt="">${esc(c.label)} <span class="n">(${n})</span></button>`
      );
    })
    .join('');
}

function visible() {
  let list = state.lots.slice();
  if (state.cat !== 'all') list = list.filter((lot) => lot.cat === state.cat);

  const query = state.search.trim().toLowerCase();
  if (query) {
    list = list.filter((lot) => `${lot.name} ${lot.seller}`.toLowerCase().includes(query));
  }

  const sorters = {
    'price-asc': (a, b) => a.price - b.price,
    'price-desc': (a, b) => b.price - a.price,
    'name-asc': (a, b) => a.name.localeCompare(b.name, 'ru'),
    'name-desc': (a, b) => b.name.localeCompare(a.name, 'ru'),
    'qty-desc': (a, b) => b.qty - a.qty,
  };
  if (sorters[state.sort]) list.sort(sorters[state.sort]);
  return list;
}

function lotActions(lot) {
  const id = esc(lot.id);
  if (lot.own) {
    return (
      `<button class="icon-btn" data-edit="${id}" type="button" title="Редактировать" aria-label="Редактировать лот">✎</button>` +
      `<button class="icon-btn danger" data-del="${id}" type="button" title="Удалить" aria-label="Удалить лот">✕</button>`
    );
  }
  if (lot.qty <= 0) return '<button class="take-btn" type="button" disabled>Нет в наличии</button>';
  if ((state.cart[lot.id] || 0) >= lot.qty) {
    return '<button class="take-btn" type="button" disabled>Всё в корзине</button>';
  }
  return `<button class="take-btn" data-add="${id}" type="button">В корзину</button>`;
}

function renderGrid() {
  const list = visible();
  if (!list.length) {
    $('#grid').innerHTML = '<div class="empty"><div class="big">◌</div>Ничего не найдено</div>';
    return;
  }
  $('#grid').innerHTML = list
    .map((lot) => {
      const rarity = RARITY_IDS.has(lot.rarity) ? lot.rarity : 'common';
      const stock = lot.qty > 0 ? `в наличии ${lot.qty}` : 'нет в наличии';
      return `
        <article class="lot rarity-${rarity}">
          ${lot.own ? '<div class="own-tag">МОЙ</div>' : ''}
          <div class="row-top">
            <div class="icon"><span class="rarity"></span><img src="${esc(safeIcon(lot.icon, catIcon(lot.cat)))}" alt="" loading="lazy"></div>
            <div class="meta">
              <div class="name" title="${esc(lot.name)}">${esc(lot.name)}</div>
              <div class="seller">${esc(lot.seller)}</div>
              <div class="coords" title="${esc(lot.coords)}">📍 ${esc(lot.coords)}</div>
            </div>
          </div>
          <div class="row-bottom">
            <div class="price">
              <img src="${esc(diamond())}" alt="">${fmt(lot.price)}
              <span class="stock${lot.qty <= 0 ? ' zero' : ''}">${stock}</span>
            </div>
            <div class="lot-actions">${lotActions(lot)}</div>
          </div>
        </article>`;
    })
    .join('');
}

function renderCart() {
  const entries = cartEntries();
  const count = entries.reduce((sum, e) => sum + e.qty, 0);
  const total = entries.reduce((sum, e) => sum + e.lot.price * e.qty, 0);

  $('#cart-count').textContent = count;
  $('#cart-head-count').textContent = count;
  $('#cart-total').innerHTML = `<img src="${esc(diamond())}" alt="">${fmt(total)}`;

  if (!entries.length) {
    $('#cart-items').innerHTML = '<div class="cart-empty"><div class="big">🛒</div>Корзина пуста</div>';
    return;
  }
  $('#cart-items').innerHTML = entries
    .map(({ lot, qty }) => {
      const id = esc(lot.id);
      return `
        <div class="cart-item">
          <div class="ci-ic"><img src="${esc(safeIcon(lot.icon, catIcon(lot.cat)))}" alt=""></div>
          <div class="ci-info">
            <div class="ci-name" title="${esc(lot.name)}">${esc(lot.name)}</div>
            <div class="ci-price">${fmt(lot.price)} алм. × ${qty} = ${fmt(lot.price * qty)} алм.</div>
            <div class="qty">
              <button data-dec="${id}" type="button" aria-label="Уменьшить количество">−</button>
              <span>${qty}</span>
              <button data-inc="${id}" type="button" aria-label="Увеличить количество" ${qty >= lot.qty ? 'disabled' : ''}>+</button>
            </div>
          </div>
        </div>`;
    })
    .join('');
}

function renderIconGrid() {
  $('#icon-grid').innerHTML = meta.icons
    .map(
      (url) =>
        `<div class="icon-cell${state.icon === url ? ' sel' : ''}" data-icon="${esc(url)}" role="button" tabindex="0" aria-label="Иконка">` +
        `<img src="${esc(url)}" alt=""></div>`
    )
    .join('');
}

function fillSelects() {
  $('#f-cat').innerHTML = meta.categories
    .map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`)
    .join('');
  $('#f-rarity').innerHTML = meta.rarities
    .map((r) => `<option value="${esc(r.id)}">${esc(r.label)}</option>`)
    .join('');
}

// ---------- Модальное окно лота ----------

function openModal(lot) {
  state.editId = lot ? lot.id : null;
  $('#modal-title').innerHTML = lot ? 'Редактировать <span>лот</span>' : 'Новый <span>лот</span>';
  $('#submit-lot-btn').textContent = lot ? 'Сохранить' : 'Выставить';

  $('#f-name').value = lot ? lot.name : '';
  $('#f-qty').value = lot ? lot.qty : 1;
  $('#f-qty').min = lot ? 0 : 1;
  $('#f-price').value = lot ? lot.price : 10;
  $('#f-seller').value = lot ? lot.seller : storage.getItem(SELLER_KEY) || '';
  $('#f-cat').value = lot ? lot.cat : meta.categories[0].id;
  $('#f-rarity').value = lot ? lot.rarity : 'common';
  $('#f-coords').value = lot ? lot.coords : '';

  const icon = lot ? lot.icon : state.icon || meta.icons[0];
  const preset = meta.icons.includes(icon);
  state.icon = preset ? icon : meta.icons[0] || '';
  $('#f-icon-url').value = preset ? '' : icon;
  renderIconGrid();

  $('#modal-overlay').classList.add('open');
  $('#create-modal').classList.add('open');
  $('#f-name').focus();
}

function closeModal() {
  $('#modal-overlay').classList.remove('open');
  $('#create-modal').classList.remove('open');
}

function readForm() {
  const iconUrl = $('#f-icon-url').value.trim();
  return {
    name: $('#f-name').value.trim(),
    qty: Number.parseInt($('#f-qty').value, 10),
    price: Number.parseInt($('#f-price').value, 10),
    seller: $('#f-seller').value.trim(),
    cat: $('#f-cat').value,
    rarity: $('#f-rarity').value,
    coords: $('#f-coords').value.trim(),
    icon: iconUrl || state.icon,
  };
}

function validateForm(data) {
  if (!data.name) return 'Введите название';
  if (!Number.isInteger(data.qty) || data.qty < (state.editId ? 0 : 1)) return 'Укажите количество';
  if (!Number.isInteger(data.price) || data.price < 1) return 'Цена — целое число от 1';
  if (!data.seller) return 'Введите ник продавца';
  if (!data.coords) return 'Введите координаты';
  return null;
}

async function submitLot() {
  const data = readForm();
  const error = validateForm(data);
  if (error) {
    toast(error, 'err');
    return;
  }

  const button = $('#submit-lot-btn');
  button.disabled = true;
  try {
    if (state.editId) {
      await api(`/api/products/${encodeURIComponent(state.editId)}`, { method: 'PUT', body: data });
      toast('Лот обновлён', 'ok');
    } else {
      await api('/api/products', { method: 'POST', body: data });
      toast('Лот выставлен!', 'ok');
    }
    storage.setItem(SELLER_KEY, data.seller);
    closeModal();
    await refresh(true);
  } catch (e) {
    toast(e.message, 'err');
  } finally {
    button.disabled = false;
  }
}

async function deleteLot(id) {
  const lot = state.lots.find((l) => l.id === id);
  if (!lot) return;
  const confirmed = await confirmDialog({
    title: 'Удалить лот?',
    text: `«${lot.name}» будет удалён безвозвратно.`,
    okText: 'Удалить',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await api(`/api/products/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast('Лот удалён', 'ok');
  } catch (e) {
    toast(e.message, 'err');
  }
  await refresh(true);
}

// ---------- Корзина: открытие и заказ ----------

function openCart() {
  $('#overlay').classList.add('open');
  $('#cart').classList.add('open');
}

function closeCart() {
  $('#overlay').classList.remove('open');
  $('#cart').classList.remove('open');
}

async function checkout() {
  const entries = cartEntries();
  if (!entries.length) {
    toast('Корзина пуста', 'err');
    return;
  }
  const buyer = $('#buyer-nick').value.trim();
  if (!buyer) {
    toast('Введите ваш ник', 'err');
    $('#buyer-nick').focus();
    return;
  }
  storage.setItem(NICK_KEY, buyer);

  const button = $('#checkout-btn');
  button.disabled = true;
  try {
    const order = await api('/api/orders', {
      method: 'POST',
      body: { buyer, items: entries.map((e) => ({ id: e.lot.id, qty: e.qty })) },
    });
    state.cart = {};
    saveCart();
    closeCart();
    toast(`Заказ #${String(order.id).slice(-6)} оформлен: ${fmt(order.total)} алм.`, 'ok');
  } catch (e) {
    toast(e.message, 'err');
  } finally {
    button.disabled = false;
  }
  await refresh(true);
}

// ---------- Загрузка данных ----------

async function refresh(force = false) {
  if (!force && document.visibilityState !== 'visible') return;
  try {
    const lots = await api('/api/products');
    const json = JSON.stringify(lots);
    if (json === state.lotsJson) return;
    state.lotsJson = json;
    state.lots = lots;
    clampCart();
    renderFilters();
    renderGrid();
    renderCart();
  } catch (e) {
    if (!state.lots.length) {
      $('#grid').innerHTML = `<div class="empty"><div class="big">⚠</div>${esc(e.message)}</div>`;
    }
  }
}

// ---------- События ----------

function bind() {
  $('#open-create-btn').addEventListener('click', () => openModal(null));
  $('#close-modal-btn').addEventListener('click', closeModal);
  $('#cancel-modal-btn').addEventListener('click', closeModal);
  $('#modal-overlay').addEventListener('click', closeModal);
  $('#submit-lot-btn').addEventListener('click', submitLot);

  $('#open-cart-btn').addEventListener('click', openCart);
  $('#close-cart-btn').addEventListener('click', closeCart);
  $('#overlay').addEventListener('click', closeCart);
  $('#checkout-btn').addEventListener('click', checkout);

  $('#filters').addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    state.cat = chip.dataset.cat;
    renderFilters();
    renderGrid();
  });

  $('#grid').addEventListener('click', (event) => {
    const add = event.target.closest('[data-add]');
    const edit = event.target.closest('[data-edit]');
    const del = event.target.closest('[data-del]');
    if (add) addToCart(add.dataset.add);
    else if (edit) openModal(state.lots.find((l) => l.id === edit.dataset.edit));
    else if (del) deleteLot(del.dataset.del);
  });

  $('#cart-items').addEventListener('click', (event) => {
    const inc = event.target.closest('[data-inc]');
    const dec = event.target.closest('[data-dec]');
    if (inc) changeQty(inc.dataset.inc, 1);
    else if (dec) changeQty(dec.dataset.dec, -1);
  });

  $('#sort-select').addEventListener('change', (event) => {
    state.sort = event.target.value;
    renderGrid();
  });

  $('#search').addEventListener('input', (event) => {
    state.search = event.target.value;
    renderGrid();
  });

  const pickIcon = (cell) => {
    state.icon = cell.dataset.icon;
    $('#f-icon-url').value = '';
    renderIconGrid();
  };
  $('#icon-grid').addEventListener('click', (event) => {
    const cell = event.target.closest('.icon-cell');
    if (cell) pickIcon(cell);
  });
  $('#icon-grid').addEventListener('keydown', (event) => {
    const cell = event.target.closest('.icon-cell');
    if (cell && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      pickIcon(cell);
    }
  });

  $('#f-icon-url').addEventListener('input', (event) => {
    const url = event.target.value.trim();
    state.icon = url || meta.icons[0] || '';
    renderIconGrid();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeModal();
      closeCart();
    }
  });
}

// ---------- Запуск ----------

async function init() {
  installImgFallback();
  bind();
  $('#buyer-nick').value = storage.getItem(NICK_KEY) || '';

  try {
    await loadMeta();
    fillSelects();
    state.icon = meta.icons[0] || '';
    renderIconGrid();
  } catch (e) {
    toast(e.message, 'err');
  }

  await refresh(true);
  poll(() => refresh(false), 20_000);
}

init();
