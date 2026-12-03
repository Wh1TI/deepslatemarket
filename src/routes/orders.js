'use strict';

const express = require('express');
const { AppError } = require('../errors');
const { nick: validateNick, orderItems: validateOrderItems } = require('../validate');

// Допустимые переходы между статусами заказа.
const TRANSITIONS = {
  new: ['taken'],
  taken: ['done', 'new'],
  done: ['taken'],
};

function ordersRouter({ store, auth, limiters }) {
  const router = express.Router();
  const courier = auth.requireRole('courier', 'admin');
  const admin = auth.requireRole('admin');

  router.get('/', courier, (_req, res) => {
    res.json(store.orders.list());
  });

  // Оформление заказа: сумму и состав считает сервер по базе, клиент присылает только id и количество.
  router.post('/', limiters.createOrder, (req, res) => {
    const body = req.body || {};
    const buyer = validateNick(body.buyer, 'Ник покупателя');
    const items = validateOrderItems(body.items);
    if (store.bans.isBanned(buyer)) throw new AppError(403, 'Этот ник заблокирован');

    const order = store.orders.create(buyer, items);
    res.status(201).json({ id: order.id, total: order.total, items: order.items });
  });

  const move = (to) => (req, res) => {
    const order = store.orders.get(req.params.id);
    if (!order) throw new AppError(404, 'Заказ не найден');
    if (order.status === to) return res.json(order);

    const allowed = TRANSITIONS[order.status] || [];
    if (!allowed.includes(to)) throw new AppError(409, 'Недопустимая смена статуса');

    const updated = store.orders.setStatus(order.id, to, order.status);
    if (!updated) throw new AppError(409, 'Статус заказа уже изменён другим пользователем');
    return res.json(updated);
  };
  router.post('/:id/take', courier, move('taken'));
  router.post('/:id/done', courier, move('done'));
  router.post('/:id/release', courier, move('new'));

  // Удаление заказа возвращает на склад всё, что не было доставлено.
  router.delete('/:id', admin, (req, res) => {
    if (!store.orders.remove(req.params.id)) throw new AppError(404, 'Заказ не найден');
    res.json({ ok: true });
  });

  router.delete('/', admin, (req, res) => {
    const scope = req.query.scope;
    if (scope !== 'done' && scope !== 'all') {
      throw new AppError(400, 'Укажите scope=done или scope=all');
    }
    res.json({ deleted: store.orders.clear(scope) });
  });

  router.post('/:id/block', admin, (req, res) => {
    if (!store.orders.get(req.params.id)) throw new AppError(404, 'Заказ не найден');
    store.orders.block(req.params.id);
    res.json({ ok: true });
  });

  router.delete('/:id/block', admin, (req, res) => {
    if (!store.orders.get(req.params.id)) throw new AppError(404, 'Заказ не найден');
    store.orders.unblock(req.params.id);
    res.json({ ok: true });
  });

  return router;
}

module.exports = ordersRouter;
