'use strict';
/**
 * The Founder's shipping centre under /control.
 *
 * It reads across every merchant and writes nothing: monitoring and reports
 * only, so nobody's records can be changed from here.
 */
const express = require('express');
const errorView = require('../views/error');
const views = require('../views/controlShipping');
const controlViews = require('../views/control');
const controlShipping = require('../services/controlShipping');
const page = require('./pageContext');
const { bi } = require('../core/i18n');

const router = express.Router();

function denied(res) {
  return errorView.send(res, 403, {
    titleAr: 'مش مسموح',
    titleEn: 'Not allowed',
    messageAr: 'الصفحة دي للفاوندر بس.',
    messageEn: 'This page is for the Founder only.'
  });
}

// The control router already refuses anyone who is not platform staff; this is
// the second check, so a merchant session can never reach the cross-tenant view.
function canSee(req) {
  return !!(req.user && req.user.isPlatform);
}

router.get('/', async (req, res, next) => {
  try {
    if (!canSee(req)) return denied(res);
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      controlViews.page(ctx, {
        title: bi(req.locale, 'مركز الشحن', 'Shipping centre'),
        active: 'shipping',
        subtitle: bi(req.locale, 'كل الشركات وكل المتاجر، قراءة فقط', 'Every carrier and every merchant, read-only'),
        body: views.shippingCentre(ctx, { stats: controlShipping.overview(), reports: controlShipping.REPORTS })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/report.csv', (req, res, next) => {
  try {
    if (!canSee(req)) return denied(res);
    const name = String(req.query.report || '');
    const csv = controlShipping.reportCsv(name);
    if (!csv) {
      return errorView.send(res, 404, {
        titleAr: 'التقرير مش موجود',
        titleEn: 'Report not found',
        messageAr: 'التقرير ده مش موجود.',
        messageEn: 'That report does not exist.'
      });
    }
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${controlShipping.REPORTS[name].title}.csv"`);
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
