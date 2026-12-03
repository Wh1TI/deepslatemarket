'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// Локальные настройки из файла .env (если он есть) — для продакшена задавайте переменные окружения.
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch (err) {
    console.warn('Не удалось прочитать .env:', err.message);
  }
}

const { loadConfig } = require('./src/config');
const { openDb } = require('./src/db');
const { createApp } = require('./src/app');

const config = loadConfig();

// Если пароли не заданы, генерируем временные — так сервер не останется открытым.
const generated = [];
if (!config.adminPassword) {
  config.adminPassword = crypto.randomBytes(9).toString('base64url');
  generated.push(['ADMIN_PASSWORD', config.adminPassword]);
}
if (!config.courierPassword) {
  config.courierPassword = crypto.randomBytes(9).toString('base64url');
  generated.push(['COURIER_PASSWORD', config.courierPassword]);
}

const db = openDb(config);
const app = createApp({ db, config });

const server = app.listen(config.port, config.host, () => {
  const base = `http://localhost:${config.port}`;
  console.log('===========================================');
  console.log('  DEEPSLATE SERVER запущен');
  console.log('  Витрина:  ' + base + '/');
  console.log('  Курьер:   ' + base + '/courier.html');
  console.log('  Админка:  ' + base + '/admin.html');
  console.log('===========================================');

  if (generated.length) {
    console.log('ВНИМАНИЕ: пароли не заданы, сгенерированы временные:');
    for (const [name, value] of generated) console.log(`  ${name}=${value}`);
    console.log('Они меняются при каждом перезапуске. Задайте свои в .env или переменных окружения.');
  }
  if (config.secretGenerated) {
    console.log('SESSION_SECRET не задан: после перезапуска всем придётся войти заново.');
  }
});

let closing = false;
function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`\nПолучен ${signal}, останавливаю сервер...`);
  server.close(() => {
    try {
      db.close();
    } catch {
      /* уже закрыта */
    }
    process.exit(0);
  });
  setTimeout(() => {
    try {
      db.close();
    } catch {
      /* уже закрыта */
    }
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
