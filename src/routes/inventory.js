'use strict';
/**
 * The stock screen: warehouses, levels, the ledger, counts and transfers.
 *
 * Every action here writes a movement with its reason and its actor, so the
 * number on screen always has a history behind it. Nothing on this screen is a
 * placeholder: each button posts and changes the ledger.
 */
const express = require('express');
const http = require('../core/http');
const rbac = require('../core/rbac');
const errorView = require('../views/error');
const inventory = require('../services/inventory');
const db = require('../db');
const views = require('../views/inventory');
const page = require('./pageContext');
const appViews = require('../views/app');
const { bi } = require('../core/i18n');

const router = express.Router();

function denied(res) {
  return errorView.send(res, 403, {
    titleAr: 'مش مسموح',
    titleEn: 'Not allowed',
    messageAr: 'الحساب ده مش عنده صلاحية المخزون.',
    messageEn: 'This account has no inventory permission.'
  });
}

function products(tenantId) {
  return db.all('SELECT id, name, sku FROM products WHERE tenant_id = ? AND is_active = 1 ORDER BY name COLLATE NOCASE', [tenantId]);
}

router.get('/', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.inventory.view')) return denied(res);
    const tenantId = req.tenant.id;
    inventory.ensureDefaultWarehouse(tenantId);
    const ctx = await page.ctxFor(req);
    const warehouses = inventory.listWarehouses(tenantId);
    const warehouseId = String(req.query.warehouse || '') || (warehouses[0] ? warehouses[0].id : null);
    const data = {
      warehouses,
      warehouseId,
      levels: inventory.levels(tenantId, { warehouseId }),
      allLevels: inventory.levels(tenantId),
      movements: inventory.movements(tenantId, { limit: 60 }),
      low: inventory.lowStock(tenantId),
      products: products(tenantId),
      canManage: rbac.can(req, 'app.inventory.manage')
    };
    return res.type('html').send(
      appViews.page(ctx, {
        title: bi(req.locale, 'المخزون', 'Inventory'),
        active: 'inventory',
        subtitle: bi(req.locale, 'أرصدة كل مخزن، وكل حركة داخلة أو خارجة بسببها', 'Every warehouse balance, and every movement with its reason'),
        body: views.inventoryPage(ctx, data)
      })
    );
  } catch (err) {
    return next(err);
  }
});

function guard(req, res) {
  if (!rbac.can(req, 'app.inventory.manage')) {
    denied(res);
    return false;
  }
  return true;
}

router.post('/warehouses', async (req, res, next) => {
  try {
    if (!guard(req, res)) return;
    inventory.saveWarehouse({ tenantId: req.tenant.id, data: req.body, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتضاف المخزن.', 'Warehouse added.') });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, '/app/inventory');
});

router.post('/move', async (req, res, next) => {
  try {
    if (!guard(req, res)) return;
    const delta = Math.round(Number(req.body.delta) || 0);
    if (!delta) throw new Error('اكتب كمية أكبر من صفر (سالب للصرف)');
    inventory.move({
      tenantId: req.tenant.id,
      warehouseId: String(req.body.warehouse_id || ''),
      productId: String(req.body.product_id || ''),
      delta,
      reason: String(req.body.reason || 'manual'),
      note: req.body.note,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتسجلت الحركة.', 'Movement recorded.') });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, '/app/inventory');
});

router.post('/transfer', async (req, res, next) => {
  try {
    if (!guard(req, res)) return;
    const result = inventory.transfer({
      tenantId: req.tenant.id,
      fromWarehouseId: String(req.body.from_warehouse_id || ''),
      toWarehouseId: String(req.body.to_warehouse_id || ''),
      productId: String(req.body.product_id || ''),
      qty: req.body.qty,
      note: req.body.note,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, `اتعمل تحويل ${result.qty} قطعة.`, `Transferred ${result.qty} units.`) });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, '/app/inventory');
});

router.post('/count', async (req, res, next) => {
  try {
    if (!guard(req, res)) return;
    inventory.count({
      tenantId: req.tenant.id,
      warehouseId: String(req.body.warehouse_id || ''),
      productId: String(req.body.product_id || ''),
      counted: req.body.counted,
      note: req.body.note,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتسجل الجرد والفرق.', 'Count and difference recorded.') });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, '/app/inventory');
});

router.post('/reorder', async (req, res, next) => {
  try {
    if (!guard(req, res)) return;
    inventory.setReorderPoint({
      tenantId: req.tenant.id,
      warehouseId: String(req.body.warehouse_id || ''),
      productId: String(req.body.product_id || ''),
      point: req.body.reorder_point
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتحفظ حد إعادة الطلب.', 'Reorder level saved.') });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, '/app/inventory');
});

module.exports = router;
