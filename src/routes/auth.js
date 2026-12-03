'use strict';

const express = require('express');
const { AppError } = require('../errors');

function authRouter({ auth, config, limiters }) {
  const router = express.Router();

  router.post('/login', limiters.login, (req, res) => {
    const body = req.body || {};
    const role = body.role;
    if (role !== 'admin' && role !== 'courier') throw new AppError(400, 'Неизвестная роль');

    const actual = auth.checkPassword(body.password);
    // Админ может войти и на страницу курьера; курьер в админку — нет.
    if (!actual || (role === 'admin' && actual !== 'admin')) {
      throw new AppError(401, 'Неверный пароль');
    }

    limiters.login.reset(req);
    res.json({ token: auth.sign(actual), role: actual, expiresAt: Date.now() + config.tokenTtlMs });
  });

  router.get('/me', (req, res) => {
    if (!req.auth) throw new AppError(401, 'Требуется вход');
    res.json({ role: req.auth.role, expiresAt: req.auth.expiresAt });
  });

  return router;
}

module.exports = authRouter;
