'use strict';

/**
 * Простейший ограничитель запросов в памяти процесса (по IP).
 * Для одного сервера этого достаточно; при нескольких процессах нужен общий стор.
 */
const IP_RE = /^[0-9a-fA-F:.]{3,45}$/;

function rateLimit({
  windowMs,
  max,
  message = 'Слишком много запросов. Подождите немного.',
  clientIpHeader = '',
}) {
  const hits = new Map();

  /**
   * Ключ для подсчёта запросов. Если задан заголовок (например, CF-Connecting-IP на Render),
   * берём IP из него: он перезаписывается прокси и не подделывается клиентом.
   */
  const keyOf = (req) => {
    if (clientIpHeader) {
      const value = req.get(clientIpHeader);
      if (value && IP_RE.test(value.trim())) return value.trim();
    }
    return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
  };

  function sweep(now) {
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }

  function limiter(req, res, next) {
    const now = Date.now();
    if (hits.size > 10_000) sweep(now);

    const key = keyOf(req);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    if (entry.count > max) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      return res.status(429).json({ error: message });
    }
    return next();
  }

  limiter.reset = (req) => {
    hits.delete(keyOf(req));
  };

  return limiter;
}

module.exports = { rateLimit };
