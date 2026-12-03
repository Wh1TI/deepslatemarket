'use strict';

const express = require('express');
const { AppError } = require('../errors');
const { product: validateProduct } = require('../validate');

const CLIENT_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * Товары. Создавать лоты может любой; редактировать и удалять — только автор
 * (по секретному токену браузера, X-Client-Token) или админ.
 */
function productsRouter({ store, auth, config, limiters }) {
  const router = express.Router();

  const ownerHash = (req) => {
    const token = req.get('x-client-token');
    return token && CLIENT_TOKEN_RE.test(token) ? auth.clientHash(token) : null;
  };

  const serialize = (row, hash) => ({
    id: row.id,
    name: row.name,
    cat: row.cat,
    price: row.price,
    qty: row.qty,
    seller: row.seller,
    coords: row.coords,
    rarity: row.rarity,
    icon: row.icon || '',
    created_at: row.created_at || 0,
    own: !!hash && !!row.owner_hash && row.owner_hash === hash,
  });

  const loadForManage = (req) => {
    const row = store.products.get(req.params.id);
    if (!row) throw new AppError(404, 'Товар не найден');
    const hash = ownerHash(req);
    const isOwner = !!hash && !!row.owner_hash && row.owner_hash === hash;
    if (req.role !== 'admin' && !isOwner) throw new AppError(403, 'Нет прав на изменение этого товара');
    return row;
  };

  router.get('/', (req, res) => {
    const hash = ownerHash(req);
    res.json(store.products.list().map((row) => serialize(row, hash)));
  });

  router.post('/', limiters.createProduct, (req, res) => {
    const data = validateProduct(req.body, { iconHosts: config.iconHosts });
    if (store.bans.isBanned(data.seller)) throw new AppError(403, 'Этот ник заблокирован');

    const hash = ownerHash(req);
    const row = store.products.create(data, hash);
    res.status(201).json({ id: row.id, product: serialize(row, hash) });
  });

  router.put('/:id', (req, res) => {
    const row = loadForManage(req);
    const data = validateProduct(req.body, { iconHosts: config.iconHosts });
    if (store.bans.isBanned(data.seller)) throw new AppError(403, 'Этот ник заблокирован');

    const updated = store.products.update(row.id, data);
    res.json({ product: serialize(updated, ownerHash(req)) });
  });

  router.delete('/:id', (req, res) => {
    const row = loadForManage(req);
    store.products.remove(row.id);
    res.json({ ok: true });
  });

  return router;
}

module.exports = productsRouter;
