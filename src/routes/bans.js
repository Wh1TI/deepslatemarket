'use strict';

const express = require('express');
const { AppError } = require('../errors');
const { nick: validateNick } = require('../validate');

function bansRouter({ store, auth }) {
  const router = express.Router();
  const admin = auth.requireRole('admin');

  router.get('/', admin, (_req, res) => {
    res.json(store.bans.list());
  });

  router.post('/', admin, (req, res) => {
    const nick = validateNick((req.body || {}).nick, 'Ник');
    const result = store.bans.add(nick);
    if (result.already) throw new AppError(409, 'Этот ник уже забанен');
    res.status(201).json({ nick });
  });

  router.delete('/:nick', admin, (req, res) => {
    const nick = validateNick(req.params.nick, 'Ник');
    if (!store.bans.remove(nick)) throw new AppError(404, 'Этот ник не забанен');
    res.json({ ok: true });
  });

  return router;
}

module.exports = bansRouter;
