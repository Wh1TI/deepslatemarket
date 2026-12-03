'use strict';

const express = require('express');
const {
  PUBLIC_DIR,
  TEXTURES_BASE,
  DIAMOND_ICON,
  CATEGORIES,
  RARITIES,
  ICON_CHOICES,
  LIMITS,
} = require('./config');
const { createAuth } = require('./auth');
const { createStore } = require('./store');
const { rateLimit } = require('./rateLimit');
const authRouter = require('./routes/auth');
const productsRouter = require('./routes/products');
const ordersRouter = require('./routes/orders');
const bansRouter = require('./routes/bans');

const CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' https: data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
];

function securityHeaders(config) {
  const csp = CSP_DIRECTIVES.slice();
  if (!config.allowFraming) csp.push("frame-ancestors 'none'");

  const headers = {
    'Content-Security-Policy': csp.join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  };
  if (!config.allowFraming) headers['X-Frame-Options'] = 'DENY';

  return (_req, res, next) => {
    res.set(headers);
    next();
  };
}

function requestLogger(req, res, next) {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    if (!req.originalUrl.startsWith('/api') && res.statusCode < 400) return;
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    console.log(
      `${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(1)}ms`
    );
  });
  next();
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  let status = err.status || err.statusCode || 500;
  let message = status < 500 ? err.message : 'Внутренняя ошибка сервера';

  if (err.type === 'entity.parse.failed') {
    status = 400;
    message = 'Некорректный JSON в запросе';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    message = 'Слишком большой запрос';
  }

  if (status >= 500) console.error(`[error] ${req.method} ${req.originalUrl}`, err);

  return res.status(status).json({ error: message || 'Ошибка запроса' });
}

function createApp({ db, config }) {
  const app = express();
  const store = createStore(db);
  const auth = createAuth({
    secret: config.sessionSecret,
    adminPassword: config.adminPassword,
    courierPassword: config.courierPassword,
    tokenTtlMs: config.tokenTtlMs,
  });
  const limit = (options) => rateLimit({ ...options, clientIpHeader: config.clientIpHeader });
  const limiters = {
    api: limit(config.limits.api),
    login: limit({
      ...config.limits.login,
      message: 'Слишком много попыток входа. Подождите несколько минут.',
    }),
    createProduct: limit({
      ...config.limits.createProduct,
      message: 'Слишком много лотов. Подождите минуту.',
    }),
    createOrder: limit({
      ...config.limits.createOrder,
      message: 'Слишком много заказов. Подождите минуту.',
    }),
  };

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(securityHeaders(config));
  if (config.logRequests) app.use(requestLogger);

  // --- API ---
  // Проверка живости — до ограничителя запросов, чтобы её не съедали лимиты.
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', uptime: Math.round(process.uptime()) });
  });

  app.use('/api', limiters.api);
  app.use(express.json({ limit: '64kb' }));
  app.use(auth.attach);

  app.get('/api/meta', (_req, res) => {
    res.json({
      texturesBase: TEXTURES_BASE,
      diamond: DIAMOND_ICON,
      categories: CATEGORIES,
      rarities: RARITIES,
      icons: ICON_CHOICES,
      limits: LIMITS,
    });
  });

  app.use('/api/auth', authRouter({ auth, config, limiters }));
  app.use('/api/products', productsRouter({ store, auth, config, limiters }));
  app.use('/api/orders', ordersRouter({ store, auth, limiters }));
  app.use('/api/bans', bansRouter({ store, auth, limiters }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Метод API не найден' }));

  // --- статика: только папка public, исходники и база наружу не отдаются ---
  app.use(express.static(PUBLIC_DIR, { index: 'index.html', dotfiles: 'ignore' }));
  app.use((_req, res) => res.status(404).type('text/plain; charset=utf-8').send('404 — страница не найдена'));

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
