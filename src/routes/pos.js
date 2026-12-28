'use strict';
/**
 * Counter pages, mounted inside the tenant workspace at /app/pos.
 *
 * The screens call the POS service directly (like the shipping desk does), and
 * every read and write still passes the permission check on the way in: the
 * module guard runs in the workspace middleware, and each handler here checks
 * its own permission before touching anything.
 */
const express = require('express');
const http = require('../core/http');
const rbac = require('../core/rbac');
const errorView = require('../views/error');
const posService = require('../services/pos');
const storeService = require('../services/store');
const views = require('../views/pos');
const printViews = require('../views/print');
const appViews = require('../views/app');
const page = require('./pageContext');
const { bi } = require('../core/i18n');

const router = express.Router();

function denied(res, messageAr, messageEn) {
  return errorView.send(res, 403, {
    titleAr: 'مش مسموح',
    titleEn: 'Not allowed',
    messageAr: messageAr || 'الحساب ده مش عنده صلاحية الكاشير.',
    messageEn: messageEn || 'This account cannot use the counter.'
  });
}

function failure(locale, err) {
  return (err && (locale === 'en' ? err.message : err.messageAr || err.message)) || 'حصل خطأ';
}

// ── The cashier screen ─────────────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.pos.view')) return denied(res);
    const ctx = await page.ctxFor(req);
    const tenantId = req.tenant.id;
    const shift = posService.currentShift(tenantId);
    return res.type('html').send(
      views.cashier(ctx, {
        shift,
        totals: shift ? posService.shiftTotals(shift) : null,
        products: posService.searchProducts(tenantId, '', { limit: 12 }),
        holds: posService.listHolds(tenantId),
        next_invoice: posService.nextNumberPreview(tenantId, 'invoice'),
        methods: posService.METHODS.map((key) => ({ key, label: posService.METHOD_LABEL[key] })),
        settings: posService.settingsFor(tenantId),
        // The control is hidden without the permission, and the server refuses
        // the sale anyway: the screen is a convenience, not the guard.
        canDiscount: rbac.can(req, 'app.pos.discount')
      })
    );
  } catch (err) {
    return next(err);
  }
});

// ── Drawer ─────────────────────────────────────────────────────────────────
router.get('/shift', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.pos.view')) return denied(res);
    const ctx = await page.ctxFor(req);
    const tenantId = req.tenant.id;
    const shift = posService.currentShift(tenantId);
    return res.type('html').send(
      views.shiftPage(ctx, {
        shift,
        totals: shift ? posService.shiftTotals(shift) : null,
        history: posService.listShifts(tenantId),
        settings: posService.settingsFor(tenantId),
        canManage: rbac.can(req, 'app.pos.settings')
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/shift/open', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.pos.shift')) return denied(res, 'مش مسموح تفتح وردية.', 'You cannot open a shift.');
    posService.openShift({ tenantId: req.tenant.id, openingFloat: req.body.opening_float, actor: req.user, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الوردية اتفتحت. ابدأ البيع.', 'The shift is open. Start selling.') });
    return res.redirect(303, '/app/pos');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: failure(req.locale, err) });
    return res.redirect(303, '/app/pos/shift');
  }
});

router.post('/settings', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.pos.settings')) return denied(res, 'مش مسموح تعدّل إعدادات الكاشير.', 'You cannot change the counter settings.');
    posService.updateSettings({ tenantId: req.tenant.id, maxDiscountPercent: req.body.max_discount_percent, actor: req.user, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'أقصى خصم اتحدّث.', 'The discount ceiling is updated.') });
    return res.redirect(303, '/app/pos/shift');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: failure(req.locale, err) });
    return res.redirect(303, '/app/pos/shift');
  }
});

router.post('/shift/movement', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.pos.shift')) return denied(res, 'مش مسموح تسجل حركة نقدية.', 'You cannot record cash movements.');
    posService.addCashMovement({
      tenantId: req.tenant.id,
      kind: req.body.kind,
      amount: req.body.amount,
      reason: req.body.reason,
      actor: req.user,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الحركة اتسجلت.', 'The movement is recorded.') });
    return res.redirect(303, '/app/pos/shift');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: failure(req.locale, err) });
    return res.redirect(303, '/app/pos/shift');
  }
});

router.post('/shift/close', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.pos.shift')) return denied(res, 'مش مسموح تقفل الوردية.', 'You cannot close a shift.');
    const totals = posService.closeShift({
      tenantId: req.tenant.id,
      countedCash: req.body.counted_cash,
      note: req.body.note,
      actor: req.user,
      req
    });
    const diff = totals.shift.difference;
    http.setFlash(res, {
      type: diff === 0 ? 'ok' : 'warn',
      message:
        diff === 0
          ? bi(req.locale, 'الوردية اتقفلت. الدرج مطابق بالظبط.', 'Shift closed. The drawer matches exactly.')
          : bi(req.locale, `الوردية اتقفلت والفرق ${diff} ج.م.`, `Shift closed with a difference of ${diff} EGP.`)
    });
    return res.redirect(303, '/app/pos/shift');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: failure(req.locale, err) });
    return res.redirect(303, '/app/pos/shift');
  }
});

// ── Returns ────────────────────────────────────────────────────────────────
router.get('/returns', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.pos.return')) return denied(res, 'مش مسموح تعمل مرتجع.', 'You cannot issue returns.');
    const ctx = await page.ctxFor(req);
    const tenantId = req.tenant.id;
    const number = String(req.query.number || '').trim();
    let invoice = null;
    let error = null;
    if (number) {
      try {
        invoice = posService.invoiceByNumber(tenantId, number);
      } catch (err) {
        error = failure(req.locale, err);
      }
    }
    return res.type('html').send(
      views.returnsPage(ctx, {
        invoice,
        returns: posService.listReturns(tenantId),
        error,
        done: String(req.query.done || '') || null
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/returns', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.pos.return')) return denied(res, 'مش مسموح تعمل مرتجع.', 'You cannot issue returns.');
    const number = String(req.body.number || '').trim();
    const lines = Object.entries(req.body)
      .filter(([key, value]) => key.startsWith('qty_') && Number(value) > 0)
      .map(([key, value]) => ({ order_item_id: key.slice(4), quantity: Number(value) }));
    const doc = posService.createReturn({
      tenantId: req.tenant.id,
      actor: req.user,
      req,
      number,
      lines,
      reason: req.body.reason,
      method: req.body.method
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, `مستند المرتجع ${doc.number} اتسجل.`, `Return document ${doc.number} issued.`) });
    return res.redirect(303, `/app/pos/returns?number=${encodeURIComponent(number)}&done=${encodeURIComponent(doc.number)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: failure(req.locale, err) });
    return res.redirect(303, `/app/pos/returns?number=${encodeURIComponent(String(req.body.number || ''))}`);
  }
});

// ── The 80mm receipt ───────────────────────────────────────────────────────
router.get('/receipt/:id', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.pos.view')) return denied(res);
    const sale = posService.getSale(req.tenant.id, req.params.id);
    if (!sale) {
      return errorView.send(res, 404, {
        titleAr: 'الفاتورة مش موجودة',
        titleEn: 'Sale not found',
        messageAr: 'الفاتورة مش موجودة.',
        messageEn: 'That sale does not exist.'
      });
    }
    const settings = storeService.ensureStore(req.tenant.id);
    return res.type('html').send(printViews.receipt80({ locale: req.locale, store: settings, branding: require('../services/tenants').branding(req.tenant.id), tenantId: req.tenant.id, order: sale }));
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
