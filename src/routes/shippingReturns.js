'use strict';
/**
 * Failed deliveries, retries and returns, mounted under /app/shipping.
 *
 * These live in their own router so the shipping page file stays about zones and
 * shipments, and so every route here can be read next to the service that does
 * the work.
 */
const express = require('express');
const http = require('../core/http');
const rbac = require('../core/rbac');
const errorView = require('../views/error');
const views = require('../views/returns');
const returns = require('../services/returns');

const page = require('./pageContext');
const { bi } = require('../core/i18n');

const router = express.Router();

function denied(res) {
  return errorView.send(res, 403, {
    titleAr: 'مش مسموح',
    titleEn: 'Not allowed',
    messageAr: 'الحساب ده مش عنده صلاحية إدارة الشحن.',
    messageEn: 'This account cannot manage shipping.'
  });
}

router.post('/shipments/:id/attempt', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const result = returns.recordAttempt({
      tenantId: req.tenant.id,
      shipmentId: req.params.id,
      reasonCode: req.body.reason_code,
      note: req.body.note,
      attemptedAt: req.body.attempted_at || null,
      nextAttemptAt: req.body.next_attempt_at || null,
      req
    });
    http.setFlash(res, {
      type: 'ok',
      message: bi(req.locale, `اتسجلت المحاولة رقم ${result.attempt}: ${result.outcome === 'refused' ? 'الشحنة بقت مرفوضة' : 'هتتعاد'}.`, `Attempt ${result.attempt} recorded: ${result.outcome}.`)
    });
    return res.redirect(303, '/ship#attempts');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#attempts');
  }
});

router.post('/shipments/:id/retry', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    returns.retry({ tenantId: req.tenant.id, shipmentId: req.params.id, nextAttemptAt: req.body.next_attempt_at || null, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الشحنة رجعت لقائمة التوصيل.', 'The shipment is back in the delivery queue.') });
    return res.redirect(303, '/ship#attempts');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#attempts');
  }
});

router.post('/shipments/:id/return', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const created = returns.startReturn({ tenantId: req.tenant.id, shipmentId: req.params.id, reason: req.body.reason, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, `اتفتح مرتجع ${created.number}.`, `Return ${created.number} opened.`) });
    return res.redirect(303, `/ship/returns?return=${encodeURIComponent(created.id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/returns');
  }
});

router.get('/returns', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const ctx = await page.ctxFor(req);
    const list = returns.list(req.tenant.id);
    const open = req.query.return ? returns.detail(req.tenant.id, req.query.return) : null;
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'المرتجعات', 'Returns'),
        active: 'shipping',
        subtitle: bi(req.locale, 'الشحنة الراجعة: استلام، فحص، مخزون، واسترداد', 'The parcel coming back: receive it, inspect it, restock, refund'),
        body: views.returnsPage(ctx, { list, open, reasons: returns.REASONS })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/returns/:id/receive', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const detail = returns.detail(req.tenant.id, req.params.id);
    if (!detail) throw new Error('المرتجع مش موجود — return not found');
    const lines = detail.items.map((item) => ({
      id: item.id,
      quantity: req.body[`qty_${item.id}`],
      condition: req.body[`condition_${item.id}`]
    }));
    const result = returns.receive({ tenantId: req.tenant.id, returnId: req.params.id, lines, notes: req.body.notes || null, req });
    http.setFlash(res, {
      type: 'ok',
      message: bi(
        req.locale,
        `اتستلم المرتجع: ${result.restockedUnits} رجعت للمخزون، ${result.damagedUnits} تالفة، والاسترداد ${result.refund} ج.م.`,
        `Received: ${result.restockedUnits} back to stock, ${result.damagedUnits} damaged, refund ${result.refund} EGP.`
      )
    });
    return res.redirect(303, `/ship/returns?return=${encodeURIComponent(req.params.id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, `/ship/returns?return=${encodeURIComponent(req.params.id)}`);
  }
});

router.post('/returns/:id/refund', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    returns.refund({ tenantId: req.tenant.id, returnId: req.params.id, amount: req.body.amount, method: req.body.method || 'cash', req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتسجل الاسترداد.', 'The refund was recorded.') });
    return res.redirect(303, `/ship/returns?return=${encodeURIComponent(req.params.id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, `/ship/returns?return=${encodeURIComponent(req.params.id)}`);
  }
});

module.exports = router;
