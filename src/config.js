'use strict';

const crypto = require('node:crypto');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

const TEXTURES_BASE =
  'https://raw.githubusercontent.com/InventivetalentDev/minecraft-assets/1.20.1/assets/minecraft/textures';
const DIAMOND_ICON = TEXTURES_BASE + '/item/diamond.png';

const CATEGORIES = [
  { id: 'block', label: 'Строительные блоки', icon: TEXTURES_BASE + '/block/bricks.png' },
  { id: 'nature', label: 'Природные блоки', icon: TEXTURES_BASE + '/block/oak_log.png' },
  { id: 'redstone', label: 'Редстоун и механизмы', icon: TEXTURES_BASE + '/block/redstone_lamp_on.png' },
  { id: 'ore', label: 'Руды и слитки', icon: TEXTURES_BASE + '/item/diamond.png' },
  { id: 'material', label: 'Материалы', icon: TEXTURES_BASE + '/item/ender_pearl.png' },
  { id: 'gear', label: 'Снаряжение', icon: TEXTURES_BASE + '/item/netherite_sword.png' },
  { id: 'food', label: 'Еда и напитки', icon: TEXTURES_BASE + '/item/golden_apple.png' },
  { id: 'book', label: 'Книги', icon: TEXTURES_BASE + '/item/enchanted_book.png' },
];

const RARITIES = [
  { id: 'common', label: 'Обычная' },
  { id: 'uncommon', label: 'Необычная' },
  { id: 'rare', label: 'Редкая' },
  { id: 'epic', label: 'Эпическая' },
  { id: 'legendary', label: 'Легендарная' },
];

const ICON_CHOICES = [
  'item/diamond.png',
  'item/emerald.png',
  'item/gold_ingot.png',
  'item/iron_ingot.png',
  'item/netherite_ingot.png',
  'block/netherite_block.png',
  'item/netherite_sword.png',
  'item/diamond_pickaxe.png',
  'item/bow.png',
  'item/ender_pearl.png',
  'item/enchanted_book.png',
  'item/golden_apple.png',
  'item/bread.png',
  'block/diamond_block.png',
  'block/gold_block.png',
  'block/emerald_block.png',
  'block/oak_log.png',
  'block/bricks.png',
  'block/redstone_lamp_on.png',
  'block/crafting_table_front.png',
  'block/obsidian.png',
  'block/tnt_side.png',
  'item/compass_00.png',
].map((p) => TEXTURES_BASE + '/' + p);

const LIMITS = {
  name: 60,
  nick: 24,
  coords: 80,
  iconUrl: 300,
  price: 1_000_000,
  qty: 100_000,
  orderItems: 50,
};

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Собирает конфигурацию из переменных окружения.
 * Принимает объект окружения явно, чтобы конфиг можно было проверить в тестах.
 */
function loadConfig(env = process.env) {
  const sessionSecret = env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
  const iconHosts = (env.ICON_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  return {
    nodeEnv: env.NODE_ENV || 'development',
    port: int(env.PORT, 3000),
    host: env.HOST || '0.0.0.0',
    dbPath: env.DB_PATH ? path.resolve(env.DB_PATH) : path.join(ROOT, 'market.db'),
    trustProxy: int(env.TRUST_PROXY, 0),
    // Заголовок с настоящим IP клиента (например, CF-Connecting-IP за Cloudflare / Render).
    clientIpHeader: (env.CLIENT_IP_HEADER || '').trim(),
    seedDemo: env.SEED_DEMO !== '0',
    logRequests: env.LOG_REQUESTS !== '0',
    allowFraming: env.ALLOW_FRAMING === '1',
    sessionSecret,
    secretGenerated: !env.SESSION_SECRET,
    adminPassword: env.ADMIN_PASSWORD || '',
    courierPassword: env.COURIER_PASSWORD || '',
    tokenTtlMs: Math.max(1, int(env.TOKEN_TTL_HOURS, 12)) * 60 * 60 * 1000,
    iconHosts,
    limits: {
      api: { windowMs: 60_000, max: int(env.RATE_LIMIT_API, 600) },
      login: { windowMs: 5 * 60_000, max: int(env.RATE_LIMIT_LOGIN, 10) },
      createProduct: { windowMs: 60_000, max: int(env.RATE_LIMIT_PRODUCTS, 20) },
      createOrder: { windowMs: 60_000, max: int(env.RATE_LIMIT_ORDERS, 10) },
    },
  };
}

module.exports = {
  ROOT,
  PUBLIC_DIR,
  TEXTURES_BASE,
  DIAMOND_ICON,
  CATEGORIES,
  RARITIES,
  ICON_CHOICES,
  LIMITS,
  loadConfig,
};
