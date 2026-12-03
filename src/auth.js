'use strict';

const crypto = require('node:crypto');

const sha256hex = (value) => crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');

/** Сравнение строк за постоянное время (через их SHA-256, чтобы не зависеть от длины). */
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * Авторизация по паролю с подписанным токеном (HMAC-SHA256).
 * Токен не хранится на сервере: он содержит роль и срок действия, подпись проверяется секретом.
 */
function createAuth({ secret, adminPassword, courierPassword, tokenTtlMs }) {
  const key = crypto.createHash('sha256').update(String(secret), 'utf8').digest();

  function sign(role, now = Date.now()) {
    const payload = Buffer.from(JSON.stringify({ r: role, e: now + tokenTtlMs }), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', key).update('v1.' + payload).digest('base64url');
    return `v1.${payload}.${sig}`;
  }

  function verify(token, now = Date.now()) {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== 'v1') return null;

    const expected = crypto.createHmac('sha256', key).update('v1.' + parts[1]).digest();
    let got;
    try {
      got = Buffer.from(parts[2], 'base64url');
    } catch {
      return null;
    }
    if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) return null;

    let payload;
    try {
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!payload || typeof payload.e !== 'number' || payload.e <= now) return null;
    if (payload.r !== 'admin' && payload.r !== 'courier') return null;
    return { role: payload.r, expiresAt: payload.e };
  }

  /** Возвращает роль по паролю: 'admin', 'courier' или null. */
  function checkPassword(input) {
    if (typeof input !== 'string' || input.length === 0) return null;
    if (adminPassword && safeEqual(input, adminPassword)) return 'admin';
    if (courierPassword && safeEqual(input, courierPassword)) return 'courier';
    return null;
  }

  function tokenFrom(req) {
    const header = req.get('authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    return match ? match[1].trim() : null;
  }

  /** Кладёт в req.role роль владельца токена (или null). */
  function attach(req, _res, next) {
    const claims = verify(tokenFrom(req));
    req.auth = claims;
    req.role = claims ? claims.role : null;
    next();
  }

  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.role) return res.status(401).json({ error: 'Требуется вход' });
      if (!roles.includes(req.role)) return res.status(403).json({ error: 'Недостаточно прав' });
      return next();
    };
  }

  return { sign, verify, checkPassword, attach, requireRole, clientHash: sha256hex };
}

module.exports = { createAuth };
