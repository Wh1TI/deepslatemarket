'use strict';

const { CATEGORIES, RARITIES, LIMITS } = require('./config');
const { ValidationError } = require('./errors');

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const NICK_RE = /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$/u;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const CATEGORY_IDS = CATEGORIES.map((c) => c.id);
const RARITY_IDS = RARITIES.map((r) => r.id);

function text(value, field, { min = 1, max = 100 } = {}) {
  if (typeof value !== 'string') throw new ValidationError(`Поле «${field}» обязательно`);
  const v = value.trim();
  if (v.length < min) throw new ValidationError(`Поле «${field}»: минимум ${min} симв.`);
  if (v.length > max) throw new ValidationError(`Поле «${field}»: не больше ${max} симв.`);
  if (CONTROL_CHARS.test(v)) throw new ValidationError(`Поле «${field}» содержит недопустимые символы`);
  return v;
}

function integer(value, field, { min, max }) {
  let n;
  if (typeof value === 'number') {
    n = value;
  } else if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    n = Number(value.trim());
  } else {
    throw new ValidationError(`Поле «${field}» должно быть целым числом`);
  }
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new ValidationError(`Поле «${field}»: число от ${min} до ${max}`);
  }
  return n;
}

function oneOf(value, list, field) {
  if (typeof value !== 'string' || !list.includes(value)) {
    throw new ValidationError(`Недопустимое значение поля «${field}»`);
  }
  return value;
}

/** Ник игрока: буквы, цифры, «_», «-», «.» и пробел; от 2 до 24 символов. */
function nick(value, field = 'Ник') {
  const v = text(value, field, { min: 2, max: LIMITS.nick });
  if (!NICK_RE.test(v)) {
    throw new ValidationError(`${field}: можно использовать буквы, цифры, «_», «-», «.» и пробел`);
  }
  return v;
}

/** URL иконки: пустая строка либо https-адрес (при желании — только с разрешённых доменов). */
function iconUrl(value, iconHosts = []) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw new ValidationError('Некорректный URL иконки');
  const v = value.trim();
  if (!v) return '';
  if (v.length > LIMITS.iconUrl) {
    throw new ValidationError(`URL иконки: не больше ${LIMITS.iconUrl} симв.`);
  }
  let url;
  try {
    url = new URL(v);
  } catch {
    throw new ValidationError('Некорректный URL иконки');
  }
  if (url.protocol !== 'https:') {
    throw new ValidationError('URL иконки должен начинаться с https://');
  }
  if (url.username || url.password) {
    throw new ValidationError('Некорректный URL иконки');
  }
  if (iconHosts.length && !iconHosts.includes(url.hostname.toLowerCase())) {
    throw new ValidationError('Иконки с этого домена не разрешены');
  }
  return url.href;
}

function product(body, { iconHosts = [] } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('Некорректные данные товара');
  }
  return {
    name: text(body.name, 'Название', { min: 1, max: LIMITS.name }),
    cat: oneOf(body.cat, CATEGORY_IDS, 'Категория'),
    price: integer(body.price, 'Цена', { min: 1, max: LIMITS.price }),
    qty: integer(body.qty === undefined ? 1 : body.qty, 'Количество', { min: 0, max: LIMITS.qty }),
    seller: nick(body.seller, 'Ник продавца'),
    coords: text(body.coords, 'Координаты', { min: 1, max: LIMITS.coords }),
    rarity:
      body.rarity === undefined || body.rarity === null || body.rarity === ''
        ? 'common'
        : oneOf(body.rarity, RARITY_IDS, 'Редкость'),
    icon: iconUrl(body.icon, iconHosts),
  };
}

/** Состав заказа: массив { id, qty }. Дубликаты объединяются. */
function orderItems(value) {
  if (!Array.isArray(value) || value.length === 0) throw new ValidationError('Корзина пуста');
  if (value.length > LIMITS.orderItems) {
    throw new ValidationError(`В заказе не больше ${LIMITS.orderItems} позиций`);
  }
  const merged = new Map();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ValidationError('Некорректный состав заказа');
    }
    if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) {
      throw new ValidationError('Некорректный товар в заказе');
    }
    const qty = integer(raw.qty, 'Количество', { min: 1, max: LIMITS.qty });
    merged.set(raw.id, (merged.get(raw.id) || 0) + qty);
  }
  return [...merged].map(([id, qty]) => ({ id, qty }));
}

module.exports = { ValidationError, text, integer, oneOf, nick, iconUrl, product, orderItems };
