'use strict';
/** The merchant's shipping dashboard route, mounted under /app/shipping. */
const express = require('express');
const rbac = require('../core/rbac');
const errorView = require('../views/error');
const dashboardViews = require('../views/shippingDashboard');
const shippingDashboard = require('../services/shippingDashboard');

const page = require('./pageContext');
const { bi } = require('../core/i18n');

const router = express.Router();

router.get('/dashboard', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) {
      return errorView.send(res, 403, {
        titleAr: 'مش مسموح',
        titleEn: 'Not allowed',
        messageAr: 'الحساب ده مش عنده صلاحية إدارة الشحن.',
        messageEn: 'This account cannot manage shipping.'
      });
    }
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'لوحة الشحن', 'Shipping dashboard'),
        active: 'dashboard',
        subtitle: bi(req.locale, 'أرقام الشحن والتحصيل والمرتجعات', 'Shipping, cash and returns in numbers'),
        body: dashboardViews.dashboardPage(ctx, { stats: shippingDashboard.shippingDashboard(req.tenant.id) })
      })
    );
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
