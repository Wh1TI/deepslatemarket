// DEEPSLATE — общие утилиты: запросы к API, авторизация, экранирование, уведомления.

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// ---------- Хранилище ----------

/** Обёртка над localStorage: если доступ закрыт (например, в sandbox-iframe), работает в памяти. */
function createStorage(getStore) {
  let store = null;
  const memory = new Map();
  try {
    store = getStore();
    store.setItem('__deepslate_probe__', '1');
    store.removeItem('__deepslate_probe__');
  } catch {
    store = null;
  }
  return {
    getItem(key) {
      if (store) {
        try {
          return store.getItem(key);
        } catch {
          /* берём из памяти */
        }
      }
      return memory.has(key) ? memory.get(key) : null;
    },
    setItem(key, value) {
      if (store) {
        try {
          store.setItem(key, String(value));
          return;
        } catch {
          /* пишем в память */
        }
      }
      memory.set(key, String(value));
    },
    removeItem(key) {
      if (store) {
        try {
          store.removeItem(key);
        } catch {
          /* игнорируем */
        }
      }
      memory.delete(key);
    },
  };
}

export const local = createStorage(() => window.localStorage);

// Секретный токен браузера: по нему сервер понимает, какие лоты создал этот посетитель.
const CLIENT_TOKEN_KEY = 'deepslate_client_token_v1';

function makeClientToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function clientToken() {
  let token = local.getItem(CLIENT_TOKEN_KEY);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token || '')) {
    token = makeClientToken();
    local.setItem(CLIENT_TOKEN_KEY, token);
  }
  return token;
}

// ---------- Авторизация ----------

let currentRole = null;
let authLostHandler = null;

export const auth = {
  key: (role) => `deepslate_token_${role}_v1`,
  get(role) {
    return local.getItem(this.key(role));
  },
  set(role, token) {
    local.setItem(this.key(role), token);
  },
  clear(role) {
    local.removeItem(this.key(role));
  },
  clearAll() {
    this.clear('admin');
    this.clear('courier');
  },
  /** Токен для роли; страница курьера может использовать админский. */
  tokenFor(role) {
    return this.get(role) || (role === 'courier' ? this.get('admin') : null);
  },
};

/** Задаёт роль, от имени которой страница делает защищённые запросы. */
export function useAuth(role) {
  currentRole = role;
}

/** Обработчик ситуации «сессия истекла или прав не хватает». */
export function setAuthLostHandler(fn) {
  authLostHandler = fn;
}

export function logout() {
  auth.clearAll();
}

// ---------- Запросы к API ----------

/**
 * Запрос к API. Возвращает разобранный JSON или бросает ApiError.
 * silent: true — не вызывать обработчик потери сессии (для проверки токена).
 */
export async function api(path, { method = 'GET', body, auth: needAuth = false, silent = false } = {}) {
  const headers = { 'X-Client-Token': clientToken() };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (needAuth) {
    const token = currentRole ? auth.tokenFor(currentRole) : null;
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Сервер недоступен');
  }

  let data = null;
  if ((res.headers.get('content-type') || '').includes('application/json')) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    if (needAuth && !silent && (res.status === 401 || res.status === 403) && authLostHandler) {
      authLostHandler(res.status);
    }
    throw new ApiError(res.status, (data && data.error) || `Ошибка ${res.status}`);
  }
  return data;
}

function setAppVisible(visible) {
  const login = document.getElementById('login');
  const app = document.getElementById('app');
  if (login) login.hidden = visible;
  if (app) app.hidden = !visible;
}

/**
 * Проверяет токен; если его нет или он не подходит — показывает экран входа
 * и ждёт успешного входа. Возвращает { role, expiresAt }.
 */
export async function guard(role) {
  useAuth(role);
  let startupError = '';

  if (auth.tokenFor(role)) {
    try {
      const me = await api('/api/auth/me', { auth: true, silent: true });
      if (role !== 'admin' || me.role === 'admin') {
        setAppVisible(true);
        return me;
      }
      auth.clear('admin');
    } catch (err) {
      if (err.status === 401) {
        auth.clear(role);
        if (role === 'courier') auth.clear('admin');
      } else {
        // Сервер недоступен или ответил ошибкой — показываем форму входа, чтобы страница не была пустой.
        startupError = err.message;
      }
    }
  }
  return showLogin(role, startupError);
}

function showLogin(role, error = '') {
  return new Promise((resolve) => {
    const form = document.getElementById('login-form');
    const pass = document.getElementById('login-pass');
    const err = document.getElementById('login-err');
    const submit = form.querySelector('button[type="submit"]');

    setAppVisible(false);
    err.textContent = error;
    pass.value = '';
    setTimeout(() => pass.focus(), 0);

    form.onsubmit = async (event) => {
      event.preventDefault();
      submit.disabled = true;
      err.textContent = '';
      try {
        const res = await api('/api/auth/login', { method: 'POST', body: { role, password: pass.value } });
        auth.set(role, res.token);
        setAppVisible(true);
        resolve(res);
      } catch (e) {
        err.textContent = e.message;
        pass.select();
      } finally {
        submit.disabled = false;
      }
    };
  });
}

// ---------- Справочники ----------

export const meta = {
  texturesBase: '',
  diamond: '',
  categories: [],
  rarities: [],
  icons: [],
  limits: {},
};

export async function loadMeta() {
  Object.assign(meta, await api('/api/meta'));
  return meta;
}

export const diamond = () => meta.diamond || '/favicon.svg';

export function catLabel(id) {
  const c = meta.categories.find((x) => x.id === id);
  return c ? c.label : String(id);
}

export function catIcon(id) {
  const c = meta.categories.find((x) => x.id === id);
  return c ? c.icon : diamond();
}

export function rarityLabel(id) {
  const r = meta.rarities.find((x) => x.id === id);
  return r ? r.label : String(id);
}

const STATUS_LABELS = { new: 'НОВЫЙ', taken: 'В ДОСТАВКЕ', done: 'ДОСТАВЛЕНО' };
export const statusLabel = (status) => STATUS_LABELS[status] || String(status);
export const isStatus = (status) => Object.hasOwn(STATUS_LABELS, status);

// ---------- Текст и безопасность ----------

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Экранирует всё, что попадает в HTML (текст и значения атрибутов). */
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c]);

/** Разделяет тысячи пробелом: 12345 → «12 345». */
export const fmt = (n) => String(Number(n) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Возвращает URL только если это https-адрес, иначе запасную иконку. */
export function safeIcon(url, fallback) {
  if (typeof url !== 'string' || !url) return fallback;
  try {
    return new URL(url).protocol === 'https:' ? url : fallback;
  } catch {
    return fallback;
  }
}

/** Если картинка не загрузилась — подставляет иконку алмаза. */
export function installImgFallback() {
  document.addEventListener(
    'error',
    (event) => {
      const img = event.target;
      if (!img || img.tagName !== 'IMG' || img.dataset.fallback) return;
      img.dataset.fallback = '1';
      img.src = diamond();
    },
    true
  );
}

// ---------- Уведомления и диалоги ----------

export function toast(message, type = '') {
  let box = document.getElementById('toasts');
  if (!box) {
    box = document.createElement('div');
    box.className = 'toasts';
    box.id = 'toasts';
    document.body.appendChild(box);
  }
  // Не копим больше четырёх уведомлений одновременно.
  while (box.children.length >= 4) box.firstElementChild.remove();

  const el = document.createElement('div');
  el.className = `toast ${type}`.trim();
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, 2600);
}

let confirmRoot = null;

function ensureConfirmRoot() {
  if (confirmRoot) return confirmRoot;
  confirmRoot = document.createElement('div');
  confirmRoot.className = 'modal-overlay';
  confirmRoot.innerHTML = `
    <div class="modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
      <div class="modal-head"><h3 id="confirm-title"></h3></div>
      <div class="modal-body"><p id="confirm-text"></p></div>
      <div class="modal-foot">
        <button class="btn" type="button" data-confirm="no">Отмена</button>
        <button class="btn primary" type="button" data-confirm="yes">Подтвердить</button>
      </div>
    </div>`;
  document.body.appendChild(confirmRoot);
  return confirmRoot;
}

/** Собственное окно подтверждения (не зависит от window.confirm, который может быть заблокирован). */
export function confirmDialog({ title = 'Подтверждение', text = '', okText = 'Подтвердить', danger = false } = {}) {
  return new Promise((resolve) => {
    const root = ensureConfirmRoot();
    const modal = root.querySelector('.modal');
    const yes = root.querySelector('[data-confirm="yes"]');
    const no = root.querySelector('[data-confirm="no"]');

    root.querySelector('#confirm-title').textContent = title;
    root.querySelector('#confirm-text').textContent = text;
    yes.textContent = okText;
    yes.classList.toggle('danger', danger);
    yes.classList.toggle('primary', !danger);

    const finish = (result) => {
      root.classList.remove('open');
      modal.classList.remove('open');
      document.removeEventListener('keydown', onKey, true);
      root.removeEventListener('click', onOverlay);
      yes.removeEventListener('click', onYes);
      no.removeEventListener('click', onNo);
      resolve(result);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    };
    const onOverlay = (event) => {
      if (event.target === root) finish(false);
    };
    const onYes = () => finish(true);
    const onNo = () => finish(false);

    document.addEventListener('keydown', onKey, true);
    root.addEventListener('click', onOverlay);
    yes.addEventListener('click', onYes);
    no.addEventListener('click', onNo);

    root.classList.add('open');
    modal.classList.add('open');
    setTimeout(() => (danger ? no : yes).focus(), 0);
  });
}

// ---------- Прочее ----------

/** Периодически вызывает fn, пока вкладка открыта; ошибки не роняют цикл. */
export function poll(fn, intervalMs) {
  let busy = false;
  const tick = async () => {
    if (busy || document.visibilityState !== 'visible') return;
    busy = true;
    try {
      await fn();
    } catch {
      /* следующий тик попробует снова */
    } finally {
      busy = false;
    }
  };
  setInterval(tick, intervalMs);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tick();
  });
}

/** Карточка заказа для панелей курьера и админа. */
export function orderCard(order, { banned = false, admin = false } = {}) {
  const status = isStatus(order.status) ? order.status : 'new';
  const items = order.items
    .map(
      (i) => `
      <div class="item">
        <img src="${esc(safeIcon(i.icon, diamond()))}" alt="">
        <span class="it-name">${esc(i.name)}</span>
        <span class="it-qty">×${Number(i.qty) || 0}</span>
      </div>`
    )
    .join('');
  const sellers = [...new Set(order.items.map((i) => `${esc(i.seller)} (${esc(i.coords)})`))];
  const id = esc(order.id);

  const statusActions = {
    new: `<button class="btn green sm" data-act="take" data-id="${id}" type="button">Взять</button>`,
    taken:
      `<button class="btn green sm" data-act="done" data-id="${id}" type="button">Доставлено</button>` +
      `<button class="btn sm" data-act="release" data-id="${id}" type="button">Вернуть</button>`,
    done: '<span class="muted">Завершён</span>',
  }[status];

  let adminActions = '';
  if (admin) {
    adminActions = `
      <div class="admin-actions">
        ${banned ? '' : `<button class="btn sm" data-act="ban" data-id="${id}" data-nick="${esc(order.buyer)}" type="button">Бан</button>`}
        ${
          order.blocked
            ? `<button class="btn green sm" data-act="unblock" data-id="${id}" type="button">Разблокировать</button>`
            : `<button class="btn sm" data-act="block" data-id="${id}" type="button">Заблокировать</button>`
        }
        <button class="btn danger sm" data-act="delete" data-id="${id}" type="button">Удалить</button>
      </div>`;
  }

  return `
    <article class="order${order.blocked ? ' blocked' : ''}">
      <div class="head">
        <span class="oid">#${esc(String(order.id).slice(-6))}</span>
        <span class="status ${status}">${statusLabel(status)}</span>
      </div>
      <div class="buyer">
        Покупатель: <b>${esc(order.buyer)}</b>
        ${banned ? '<span class="flag ban">[ЗАБАНЕН]</span>' : ''}
        ${order.blocked ? '<span class="flag block">[ЗАБЛОКИРОВАН]</span>' : ''}
      </div>
      <div class="items">${items}</div>
      <div class="meta">
        Забрать у: <b>${sellers.join(' • ')}</b><br>
        Оформлен: ${esc(fmtDate(order.created_at))}
      </div>
      <div class="foot">
        <span class="sum"><img src="${esc(diamond())}" alt="">${fmt(order.total)}</span>
        <div class="actions">${statusActions}</div>
      </div>
      ${adminActions}
    </article>`;
}
