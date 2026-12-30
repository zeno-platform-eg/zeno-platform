'use strict';
/** Shipping pages: delivery zones and (later) shipments. */
const express = require('express');
const http = require('../core/http');
const rbac = require('../core/rbac');
const errorView = require('../views/error');
const shipping = require('../services/shipping');
const views = require('../views/shipping');
const returnViews = require('../views/returns');
const printViews = require('../views/print');
const carriers = require('../services/carriers');
const returns = require('../services/returns');
const carrierWebhooks = require('../services/carriers/webhooks');
const settlements = require('../services/settlements');
const couriers = require('../services/couriers');
const courierViews = require('../views/couriers');
const merchantViews = require('../views/shipMerchants');
const shipMerchants = require('../services/shipMerchants');
const shipIntake = require('../services/shipIntake');
const shipHandoff = require('../services/shipHandoff');
const intakeViews = require('../views/shipIntake');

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

/** Taking a parcel in is creating one: the action permission, not the screen. */
function canIntake(req) {
  return rbac.can(req, 'app.shipping.create') || rbac.can(req, 'app.shipping.carriers');
}

/**
 * The token check for the two write routes on this page.
 *
 * The Ship router loads the session but does not wrap itself in the workspace's
 * CSRF guard, so the check is done here, on the routes that write: a form token,
 * or the header the upload script sends.
 */
function verifyCsrf(req) {
  const expected = req.session && req.session.csrfToken;
  if (!expected) return false;
  const provided = (req.body && req.body._csrf ? String(req.body._csrf) : '') || String(req.headers['x-csrf-token'] || '');
  return Boolean(provided) && require('../core/security').safeEqual(provided, expected);
}

router.get('/', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const zones = shipping.listZones(req.tenant.id);
    const shipments = shipping.listShipments(req.tenant.id);
    const carrierRows = carriers.listConnections(req.tenant.id);
    const carrierLogs = carriers.recentLogs(req.tenant.id, null, 10);
    const webhookStates = carrierRows.map((carrier) => carrierWebhooks.webhookState(req.tenant.id, carrier.carrier));
    const attemptRows = shipments.filter((row) => row.carrier_code).slice(0, 12).map((row) => ({ ...row, attempts: returns.attempts(req.tenant.id, row.id) }));
    const openReturns = returns.list(req.tenant.id).filter((row) => ['requested', 'in_transit', 'received'].includes(row.status));
    // The coverage panel belongs to the carrier it came from: reading it once for
    // one carrier and showing it under every card would credit Bosta with
    // ShipBlu's zones.
    const summarizeCoverage = (carrierCode) => {
      const rows = shipping.coverage(req.tenant.id, carrierCode);
      const summary = rows.reduce((acc, row) => {
        const key = row.governorate || '—';
        acc[key] = acc[key] || { governorate: key, cities: new Set(), zones: 0 };
        acc[key].cities.add(row.city);
        if (row.zone_id) acc[key].zones += 1;
        return acc;
      }, {});
      return Object.values(summary).map((entry) => ({ governorate: entry.governorate, cities: entry.cities.size, zones: entry.zones }));
    };
    const coverageByCarrier = {};
    const coverageRowsByCarrier = {};
    for (const carrier of carrierRows) {
      coverageByCarrier[carrier.carrier] = summarizeCoverage(carrier.carrier);
      coverageRowsByCarrier[carrier.carrier] = shipping.coverage(req.tenant.id, carrier.carrier);
    }
    const coverage = coverageByCarrier.shipblu || [];
    // Picking a district is two steps without JavaScript: choose the city, then
    // the district inside it. The city lives in the URL, the district is posted.
    const coverageCity = String(req.query.coverage_city || '') || null;
    const canConnect = rbac.can(req, 'app.shipping.carriers');
    const editing = req.query.zone ? zones.find((zone) => zone.id === req.query.zone) || null : null;
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'الشحن', 'Shipping'),
        active: 'desk',
        subtitle: bi(req.locale, 'مناطق التوصيل وأسعارها', 'Delivery zones and their prices'),
        body: views.zonesPage(ctx, { zones, shipments, editing, carriers: carrierRows, carrierLogs, webhooks: webhookStates, coverage, coverageByCarrier, coverageRowsByCarrier, coverageCity, attemptRows, openReturns, reasons: returns.REASONS, canConnect })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/invoices', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'فواتير الشحن', 'Shipping invoices'),
        active: 'invoices',
        subtitle: bi(req.locale, 'لكل تاجر: شحناته وتكلفتها والتحصيل.', 'Per merchant: parcels, cost and collection.'),
        body: views.invoicesPage(ctx, shipping.merchantInvoices(req.tenant.id, month))
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/users', async (req, res, next) => {
  try {
    const entitlements = require('../services/entitlements');
    const security = require('../core/security');
    const email = String(req.body.email || '').trim();
    const name = String(req.body.full_name || '').trim();
    const password = String(req.body.password || '');
    if (email && name && password.length >= 8) {
      try {
        entitlements.assertWithin(req.tenant.id, 'users', 'مستخدم');
        shipping.addStaff({
          tenantId: req.tenant.id,
          fullName: name,
          email,
          roleKey: String(req.body.role || 'shipping_staff'),
          passwordHash: security.hashPassword(password)
        });
        http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتضاف الموظف.', 'The staff member was added.') });
      } catch (err) {
        http.setFlash(res, { type: 'error', message: err.message });
      }
    } else {
      http.setFlash(res, { type: 'error', message: bi(req.locale, 'الاسم والبريد وكلمة مرور من ٨ حروف مطلوبين.', 'A name, an email and a password of 8 characters are required.') });
    }
    res.redirect(303, '/ship/users');
  } catch (err) {
    next(err);
  }
});

router.get('/users', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'المستخدمون والصلاحيات', 'Users and permissions'),
        active: 'users',
        subtitle: bi(req.locale, 'موظفو الشركة وأدوارهم.', 'The company staff and their roles.'),
        body: views.usersPage(ctx, { staff: shipping.staff(req.tenant.id) })
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/pickups', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const couriers = require('../services/couriers').list ? require('../services/couriers').list(req.tenant.id) : [];
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'جدولة الاستلام', 'Pickup scheduling'),
        active: 'pickups',
        subtitle: bi(req.locale, 'طلبات استلام الشحنات من التجار وميعادها.', 'When each merchant is collected from.'),
        body: views.pickupsPage(ctx, { pickups: shipping.listPickups(req.tenant.id), couriers })
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/pickups', async (req, res, next) => {
  try {
    const merchant = String(req.body.merchant_name || '').trim();
    const day = String(req.body.pickup_date || '').trim();
    if (merchant && day) {
      shipping.createPickup({
        tenantId: req.tenant.id,
        merchantName: merchant,
        pickupDate: day,
        windowFrom: String(req.body.window_from || '').trim() || null,
        windowTo: String(req.body.window_to || '').trim() || null,
        parcels: Number(req.body.parcels || 1),
        courierId: String(req.body.courier_id || '').trim() || null,
        notes: String(req.body.notes || '').trim() || null
      });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتحفظ طلب الاستلام.', 'The pickup was saved.') });
    }
    res.redirect(303, '/ship/pickups');
  } catch (err) {
    next(err);
  }
});

router.post('/pickups/:id/status', async (req, res, next) => {
  try {
    shipping.setPickupStatus({ tenantId: req.tenant.id, pickupId: req.params.id, status: String(req.body.status || 'scheduled') });
    res.redirect(303, '/ship/pickups');
  } catch (err) {
    next(err);
  }
});

router.get('/alerts', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'إشعارات الشحن', 'Shipping alerts'),
        active: 'alerts',
        subtitle: bi(req.locale, 'الشحنات اللي محتاجة قرار النهاردة.', 'The parcels that need a decision today.'),
        body: views.alertsPage(ctx, shipping.alerts(req.tenant.id))
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/alerts/ai-summary', async (req, res, next) => {
  try {
    const ai = require('../services/ai');
    const entitlements = require('../services/entitlements');
    const ctx = await page.ctxFor(req);
    const data = shipping.alerts(req.tenant.id);
    const cod = shipping.codReport ? shipping.codReport(req.tenant.id) : null;
    const figures = {
      late_parcels: (data.late || []).length,
      new_returns: (data.refused || []).length,
      repeated_failures: (data.repeated || []).length,
      open_settlements: (data.openSettlements || []).length,
      cod_uncollected: cod && cod.totals ? Number(cod.totals.in_field || 0) : undefined
    };
    const answer = { text: '', notice: '' };
    const rule = entitlements.rule(req.tenant.id, 'ai');
    if (rule && !rule.enabled) {
      answer.notice = bi(req.locale,
        `مساعد الشحن مش متاح في باقة ${rule.planName || ''}. ارقى الباقة عشان تستخدمه.`,
        `The shipping assistant is not part of the ${rule.planName || 'current'} plan. Upgrade to use it.`);
    } else if (!ai.available()) {
      answer.notice = bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش ملخص اتكتب.', 'No Gemini key is stored, so nothing was written.');
    } else {
      try {
        const out = await ai.shipDecisions({
          figures,
          company: (ctx.me && ctx.me.tenant && ctx.me.tenant.name) || '',
          locale: req.locale === 'en' ? 'en' : 'ar'
        });
        answer.text = out.text;
        answer.notice = bi(req.locale, 'الملخص من أرقام المكتب الحقيقية. راجعه قبل ما تعتمده.', 'The note comes from the desk\'s real numbers. Review it before acting.');
      } catch (err) {
        console.error('[ship-ai]', err.code || '', err.message);
        answer.notice = err.code === 'NO_GEMINI_KEY'
          ? bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش ملخص اتكتب.', 'No Gemini key is stored, so nothing was written.')
          : bi(req.locale, 'تعذّر الحصول على رد من Gemini. جرّب تاني.', 'Gemini did not answer. Try again.');
      }
    }
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'إشعارات الشحن', 'Shipping alerts'),
        active: 'alerts',
        subtitle: bi(req.locale, 'الشحنات اللي محتاجة قرار النهاردة.', 'The parcels that need a decision today.'),
        body: views.alertsPage(ctx, data, answer)
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/branches', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'الفروع والمخازن', 'Branches and stores'),
        active: 'branches',
        subtitle: bi(req.locale, 'أماكن تسليم الشحنات والمحافظات اللي كل فرع بيغطيها.', 'Where parcels are handed over, and what each branch covers.'),
        body: views.branchesPage(ctx, { branches: shipping.listBranches(req.tenant.id) })
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/branches', async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    if (name) {
      shipping.saveBranch({
        tenantId: req.tenant.id,
        name,
        phone: String(req.body.phone || '').trim() || null,
        governorates: String(req.body.governorates || '').trim()
      });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتحفظ الفرع.', 'The branch was saved.') });
    }
    res.redirect(303, '/ship/branches');
  } catch (err) {
    next(err);
  }
});

router.get('/cod', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'التحصيل (COD)', 'Cash on delivery'),
        active: 'cod',
        subtitle: bi(req.locale, 'المتوقع والمحصّل واللي مع المناديب.', 'Expected, collected, and what the couriers hold.'),
        body: views.codPage(ctx, shipping.codReport(req.tenant.id))
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/policy', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const ctx = await page.ctxFor(req);
    const policy = require('../services/shipPolicy');
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'إعدادات السياسة', 'Policy'),
        active: 'policy',
        subtitle: bi(
          req.locale,
          'الأرقام اللي بتحدد الطلب قبل ما حد يفكر: سعر الشحن، عمولة المندوب، سعر المنتج. والحالات اللي المندوب بيستحق فيها، وحالاتك انت.',
          'The numbers that decide an order before anyone thinks: shipping price, courier commission, product price. The statuses a courier earns at, and your own statuses.'
        ),
        body: views.policyPage(ctx, { policy: policy.get(req.tenant.id), statuses: policy.statuses(req.tenant.id) })
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/policy', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    try {
      const raw = req.body.commission_statuses;
      require('../services/shipPolicy').save({
        tenantId: req.tenant.id,
        values: {
          defaultShippingPrice: req.body.default_shipping_price,
          defaultCourierCommission: req.body.default_courier_commission,
          defaultProductPrice: req.body.default_product_price,
          commissionStatuses: Array.isArray(raw) ? raw : raw ? [raw] : []
        },
        actor: req.user,
        req
      });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الإعدادات اتحفظت.', 'The policy is saved.') });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, '/ship/policy');
  } catch (err) {
    next(err);
  }
});

router.post('/policy/status', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    try {
      const out = require('../services/shipPolicy').addStatus({
        tenantId: req.tenant.id,
        name: req.body.name,
        collection: req.body.collection,
        countsCompleted: String(req.body.counts_completed || '') === '1',
        actor: req.user,
        req
      });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, `الحالة اتضافت: ${out.name}.`, `Added: ${out.name}.`) });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, '/ship/policy');
  } catch (err) {
    next(err);
  }
});

router.get('/money', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const ctx = await page.ctxFor(req);
    const money = require('../services/money');
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'الإدارة المالية', 'Money'),
        active: 'money',
        subtitle: bi(
          req.locale,
          'الخزنة والبنك أرصدة حقيقية من القيود، وحركة داخلة وخارجة، وتحويل بين حسابين، وطلبات سحب مستنية قرارك.',
          'The drawer and the bank as real balances from the books, money in and out, a transfer between two accounts, and withdrawals waiting for your decision.'
        ),
        body: views.moneyPage(ctx, {
          accounts: money.accounts(req.tenant.id),
          requests: money.requests(req.tenant.id, { status: 'all' }),
          reasons: money.REASONS
        })
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/money/accounts', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    try {
      const out = require('../services/money').addAccount({
        tenantId: req.tenant.id,
        name: req.body.name,
        kind: req.body.kind,
        actor: req.user,
        req
      });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, `اتفتح ${out.name}.`, `${out.name} was opened.`) });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, '/ship/money');
  } catch (err) {
    next(err);
  }
});

router.post('/money/move', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    try {
      require('../services/money').move({
        tenantId: req.tenant.id,
        accountId: req.body.account_id,
        direction: req.body.direction,
        amount: req.body.amount,
        reason: req.body.reason,
        note: req.body.note,
        actor: req.user,
        req
      });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الحركة اتسجلت في القيود.', 'The movement is in the books.') });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, '/ship/money');
  } catch (err) {
    next(err);
  }
});

router.post('/money/transfer', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    try {
      require('../services/money').transfer({
        tenantId: req.tenant.id,
        fromId: req.body.from_id,
        toId: req.body.to_id,
        amount: req.body.amount,
        note: req.body.note,
        actor: req.user,
        req
      });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'التحويل اتسجل.', 'The transfer is recorded.') });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, '/ship/money');
  } catch (err) {
    next(err);
  }
});

router.post('/money/request', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    try {
      require('../services/money').requestWithdrawal({
        tenantId: req.tenant.id,
        accountId: req.body.account_id,
        amount: req.body.amount,
        reason: req.body.reason,
        requestedBy: req.user ? req.user.id : null
      });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'طلب السحب اتحفظ ومستني قرار.', 'The withdrawal request is saved and waiting.') });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, '/ship/money');
  } catch (err) {
    next(err);
  }
});

router.post('/money/request/:id/decide', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    try {
      const out = require('../services/money').decide({
        tenantId: req.tenant.id,
        requestId: req.params.id,
        decision: req.body.decision,
        note: req.body.note,
        actor: req.user,
        req
      });
      http.setFlash(res, {
        type: 'ok',
        message: out.status === 'approved' ? bi(req.locale, 'السحب اتعتمد وطلع من الحساب.', 'Approved, and the money is out.') : bi(req.locale, 'الطلب اترفض، ومفيش حاجة اتغيرت في القيود.', 'Refused, and nothing changed in the books.')
      });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, '/ship/money');
  } catch (err) {
    next(err);
  }
});

router.get('/daily', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'يومية المندوب', "The courier's day"),
        active: 'daily',
        subtitle: bi(
          req.locale,
          'لكل مندوب في يوم: الشحنات، اللي اتسلّم، التحصيل، العمولة، واللي مطلوب منه. إنت بتكتب اللي سلّمه، والباقي النظام بيحسبه.',
          'Per courier per day: parcels, deliveries, collected, commission and what he owes. You type what he handed over; the system works out the rest.'
        ),
        body: views.dailyPage(ctx, shipping.dailySheet({ tenantId: req.tenant.id, day: String(req.query.day || '') }))
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/daily/:courierId', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const day = String(req.body.day || '');
    try {
      const out = shipping.saveDay({
        tenantId: req.tenant.id,
        courierId: req.params.courierId,
        day,
        handedOver: req.body.handed_over,
        note: String(req.body.note || '').trim() || null,
        actorId: req.user ? req.user.id : null
      });
      http.setFlash(res, {
        type: 'ok',
        message: bi(req.locale, `اتسجل إنه سلّم ${out.handedOver} ج.م يوم ${out.day}.`, `Recorded ${out.handedOver} EGP handed over on ${out.day}.`)
      });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, `/ship/daily?day=${encodeURIComponent(day)}`);
  } catch (err) {
    next(err);
  }
});

router.get('/assign', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'الاسكان والإسناد', 'Assignment desk'),
        active: 'assign',
        subtitle: bi(req.locale, 'اختار المندوب، امسح الشحنات، وسلّمه القايمة مرة واحدة.', 'Pick the courier, scan the parcels, hand the run over once.'),
        body: views.assignPage(ctx, shipping.assignmentDesk(req.tenant.id, String(req.query.courier || '') || null))
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/assign/scan', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const courierId = String(req.body.courier || '');
    try {
      const out = shipping.scanParcel({
        tenantId: req.tenant.id,
        courierId,
        barcode: req.body.barcode,
        actorId: req.user ? req.user.id : null
      });
      http.setFlash(res, {
        type: 'ok',
        message: bi(req.locale, `اتمسح: ${out.shipment.tracking_number || req.body.barcode}`, `Scanned: ${out.shipment.tracking_number || req.body.barcode}`)
      });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, `/ship/assign?courier=${encodeURIComponent(courierId)}`);
  } catch (err) {
    next(err);
  }
});

router.post('/assign/remove', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    shipping.removeScan({ tenantId: req.tenant.id, scanId: String(req.body.scan_id || '') });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتشالت من القايمة.', 'Removed from the run.') });
    return res.redirect(303, `/ship/assign?courier=${encodeURIComponent(String(req.body.courier || ''))}`);
  } catch (err) {
    next(err);
  }
});

router.post('/assign/commit', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const courierId = String(req.body.courier || '');
    try {
      const out = shipping.commitAssignment({
        tenantId: req.tenant.id,
        courierId,
        actorId: req.user ? req.user.id : null,
        req
      });
      http.setFlash(res, {
        type: 'ok',
        message: bi(req.locale, `اتسلّمت ${out.assigned} شحنة لـ ${out.courier.name}.`, `${out.assigned} parcel(s) handed to ${out.courier.name}.`)
      });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, `/ship/assign?courier=${encodeURIComponent(courierId)}`);
  } catch (err) {
    next(err);
  }
});

router.get('/partial', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'المدفوع جزئيًا', 'Part-paid'),
        active: 'partial',
        subtitle: bi(req.locale, 'كل شحنة دفع العميل جزء منها، والمتبقي على كل واحدة.', 'Every parcel the customer part-paid, and what is left on each one.'),
        body: views.partialPage(ctx, shipping.partialQueue(req.tenant.id))
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/partial/:id/pay', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    try {
      const out = shipping.recordPartialPayment({
        tenantId: req.tenant.id,
        shipmentId: req.params.id,
        amount: req.body.amount,
        note: String(req.body.note || '').trim() || null,
        req
      });
      http.setFlash(res, {
        type: 'ok',
        message: out.complete
          ? bi(req.locale, 'اتسجل المبلغ، والشحنة بقت محصّلة بالكامل.', 'Recorded. The parcel is now fully collected.')
          : bi(req.locale, `اتسجل المبلغ. فاضل ${out.remaining} ج.م.`, `Recorded. ${out.remaining} EGP still owed.`)
      });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    return res.redirect(303, '/ship/partial');
  } catch (err) {
    next(err);
  }
});

router.get('/reports', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'تقارير الشحن', 'Shipping reports'),
        active: 'reports',
        subtitle: bi(req.locale, 'التسليم والمرتجعات والتحصيل من الشحنات نفسها.', 'Delivery, returns and collection, counted from the shipments themselves.'),
        body: views.reportsPage(ctx, shipping.report(req.tenant.id))
      })
    );
  } catch (err) {
    next(err);
  }
});

// ── الاستلام: the desk takes a parcel in ───────────────────────────────────
router.get('/intake', async (req, res, next) => {
  try {
    if (!canIntake(req)) return denied(res);
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'شحنة جديدة', 'New shipment'),
        active: 'intake',
        subtitle: bi(req.locale, 'استلام شحنة بإيدك، أو استيراد قايمة اليوم من ملف.', "Take a parcel in by hand, or import the day's list from a file."),
        scripts: ['/assets/ship-intake.js'],
        body: intakeViews.intakePage(ctx, {
          values: {},
          errors: {},
          merchants: shipIntake.merchants(req.tenant.id),
          recent: shipIntake.recent(req.tenant.id)
        })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/intake', async (req, res, next) => {
  try {
    if (!canIntake(req)) return denied(res);
    if (!verifyCsrf(req)) {
      return errorView.send(res, 403, {
        titleAr: 'طلب غير صالح',
        titleEn: 'Invalid request',
        messageAr: 'الصفحة انتهت صلاحيتها. أعد تحميلها وحاول تاني.',
        messageEn: 'The page expired. Reload it and try again.'
      });
    }
    const ctx = await page.ctxFor(req);
    try {
      const made = shipIntake.create({ tenantId: req.tenant.id, data: req.body, actor: req.user, req });
      http.setFlash(res, {
        type: 'ok',
        message: bi(
          req.locale,
          `اتسجلت الشحنة ${made.tracking} — ${made.order.customer_name}، تحصيل ${made.shipment.cod_amount} ج.م.`,
          `Shipment ${made.tracking} recorded — ${made.order.customer_name}, ${made.shipment.cod_amount} EGP to collect.`
        )
      });
      return res.redirect(303, '/ship');
    } catch (err) {
      if (err.code !== 'INVALID_INTAKE') throw err;
      return res.status(422).type('html').send(
        require('../views/shipShell').page(ctx, {
          title: bi(req.locale, 'شحنة جديدة', 'New shipment'),
          active: 'intake',
          subtitle: bi(req.locale, 'فيه خانة محتاجة تصحيح — البيانات اللي كتبتها محفوظة.', 'One field needs fixing — what you typed is kept.'),
          scripts: ['/assets/ship-intake.js'],
          body: intakeViews.intakePage(ctx, {
            values: err.values || req.body,
            errors: err.fields || {},
            merchants: shipIntake.merchants(req.tenant.id),
            recent: shipIntake.recent(req.tenant.id)
          })
        })
      );
    }
  } catch (err) {
    return next(err);
  }
});

router.get('/intake/template.csv', async (req, res, next) => {
  try {
    if (!canIntake(req)) return denied(res);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', 'attachment; filename="ship-intake-template.csv"');
    // The BOM is what makes Excel open Arabic column names instead of mojibake.
    return res.send(`\uFEFF${shipIntake.templateCsv()}`);
  } catch (err) {
    return next(err);
  }
});

router.post('/intake/import', express.raw({ type: () => true, limit: '8mb' }), async (req, res, next) => {
  try {
    if (!canIntake(req)) return denied(res);
    if (!verifyCsrf(req)) {
      return errorView.send(res, 403, {
        titleAr: 'طلب غير صالح',
        titleEn: 'Invalid request',
        messageAr: 'الصفحة انتهت صلاحيتها. أعد تحميلها وحاول تاني.',
        messageEn: 'The page expired. Reload it and try again.'
      });
    }
    const isBuffer = Buffer.isBuffer(req.body) && req.body.length > 0;
    const pasted = !isBuffer && req.body && typeof req.body.rows === 'string' ? req.body.rows : '';
    if (!isBuffer && !pasted.trim()) {
      http.setFlash(res, { type: 'error', message: bi(req.locale, 'مفيش ملف ولا صفوف — ارفع الملف أو الزق الصفوف.', 'No file and no rows — upload the file or paste the rows.') });
      return res.redirect(303, '/ship/intake');
    }
    const result = await shipIntake.importFile({
      tenantId: req.tenant.id,
      buffer: isBuffer ? req.body : null,
      text: pasted,
      actor: req.user,
      req
    });
    const failedLine = result.failed.slice(0, 5).map((row) => `سطر ${row.line}: ${row.message}`).join(' · ');
    const more = result.failed.length > 5 ? bi(req.locale, ` وغيرها ${result.failed.length - 5}`, ` and ${result.failed.length - 5} more`) : '';
    const summary = result.failed.length
      ? bi(
        req.locale,
        `اتسجلت ${result.created.length} شحنة من ${result.total}، وفيه ${result.failed.length} سطر محتاج تصحيح — ${failedLine}${more}`,
        `${result.created.length} of ${result.total} parcels recorded; ${result.failed.length} row(s) need fixing — ${failedLine}${more}`
      )
      : bi(
        req.locale,
        `اتسجلت ${result.created.length} شحنة من القايمة، وبوليصاتها جاهزة للطبع.`,
        `${result.created.length} parcels recorded from the list, and their waybills are ready to print.`
      );
    http.setFlash(res, { type: result.failed.length ? 'error' : 'ok', message: summary });
    return res.redirect(303, '/ship/intake');
  } catch (err) {
    if (err.code === 'EMPTY_IMPORT') {
      http.setFlash(res, { type: 'error', message: err.message });
      return res.redirect(303, '/ship/intake');
    }
    return next(err);
  }
});

router.get('/incoming', async (req, res, next) => {
  try {
    const carriersService = require('../services/carriers');
    let codes = ['shipblu', 'bosta'];
    try {
      const configured = carriersService.configuredCodes ? carriersService.configuredCodes(req.tenant.id) : null;
      if (Array.isArray(configured) && configured.length) codes = configured;
    } catch (err) { /* fall back to the two the platform knows */ }
    const ctx = await page.ctxFor(req);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'الطلبات الواردة', 'Incoming orders'),
        active: 'incoming',
        subtitle: bi(req.locale, 'شحنات التجار اللي مستنية تستلمها', 'Merchant parcels waiting to be taken in'),
        body: views.incomingPage(ctx, {
          rows: shipping.incomingOrders(req.tenant.id),
          carriers: codes,
          handoffs: shipHandoff.forCompany(req.tenant.id)
        })
      })
    );
  } catch (err) {
    next(err);
  }
});

// ── A merchant's parcel, taken in or refused ───────────────────────────────
router.post('/incoming/:id/accept', async (req, res, next) => {
  try {
    if (!canIntake(req)) return denied(res);
    if (!verifyCsrf(req)) {
      return errorView.send(res, 403, { titleAr: 'طلب غير صالح', titleEn: 'Invalid request', messageAr: 'الصفحة انتهت صلاحيتها. أعد تحميلها.', messageEn: 'The page expired. Reload it.' });
    }
    const made = shipHandoff.accept({ shipTenantId: req.tenant.id, handoffId: req.params.id, actor: req.user, req });
    http.setFlash(res, {
      type: 'ok',
      message: bi(req.locale, `اتسلمت الشحنة وبقت بوليصة ${made.tracking} — ${made.order.customer_name}.`, `Taken in as waybill ${made.tracking} — ${made.order.customer_name}.`)
    });
    return res.redirect(303, '/ship/incoming');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/incoming');
  }
});

router.post('/incoming/:id/reject', async (req, res, next) => {
  try {
    if (!canIntake(req)) return denied(res);
    if (!verifyCsrf(req)) {
      return errorView.send(res, 403, { titleAr: 'طلب غير صالح', titleEn: 'Invalid request', messageAr: 'الصفحة انتهت صلاحيتها. أعد تحميلها.', messageEn: 'The page expired. Reload it.' });
    }
    shipHandoff.reject({ shipTenantId: req.tenant.id, handoffId: req.params.id, reason: req.body.reason, actor: req.user, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتسجل الرفض، والتاجر هيشوف السبب على طلبه.', 'The refusal is recorded and the merchant will see the reason on his order.') });
    return res.redirect(303, '/ship/incoming');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/incoming');
  }
});

router.get('/merchants', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.ship.merchants')) return denied(res);
    const ctx = await page.ctxFor(req);
    const merchants = shipMerchants.list(req.tenant.id);
    const rows = merchants.map((merchant) => shipMerchants.statement(req.tenant.id, merchant.id));
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'التجار', 'Merchants'),
        active: 'merchants',
        subtitle: bi(req.locale, 'كل تاجر بسعره ورصيده وكشف حسابه', 'Every merchant, his price, his balance and his statement'),
        body: merchantViews.merchantsPage(ctx, { merchants, rows })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/merchants', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.ship.merchants')) return denied(res);
    shipMerchants.save({ tenantId: req.tenant.id, data: req.body, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتضاف التاجر.', 'Merchant added.') });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, '/ship/merchants');
});

router.get('/merchants/:id', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.ship.merchants')) return denied(res);
    const ctx = await page.ctxFor(req);
    const statement = shipMerchants.statement(req.tenant.id, req.params.id);
    const unassigned = shipping.listShipments(req.tenant.id).filter((row) => !row.merchant_id);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: statement.merchant.name,
        active: 'merchants',
        subtitle: bi(req.locale, 'كشف حسابه من شحناته', 'His statement, computed from his parcels'),
        body: merchantViews.merchantPage(ctx, { statement, unassigned })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/merchants/:id/ai-reply', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.ship.merchants')) return denied(res);
    const ai = require('../services/ai');
    const entitlements = require('../services/entitlements');
    const ctx = await page.ctxFor(req);
    const statement = shipMerchants.statement(req.tenant.id, req.params.id);
    const unassigned = shipping.listShipments(req.tenant.id).filter((row) => !row.merchant_id);
    const enquiry = String((req.body && req.body.enquiry) || '').trim();
    const draft = { text: '', notice: '' };
    const rule = entitlements.rule(req.tenant.id, 'ai');
    if (rule && !rule.enabled) {
      draft.notice = bi(req.locale,
        `مساعد الشحن مش متاح في باقة ${rule.planName || ''}. ارقى الباقة عشان تستخدمه.`,
        `The shipping assistant is not part of the ${rule.planName || 'current'} plan. Upgrade to use it.`);
    } else if (!enquiry) {
      draft.notice = bi(req.locale, 'الصق استفسار التاجر الأول.', 'Paste the merchant\'s enquiry first.');
    } else if (!ai.available()) {
      draft.notice = bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش رد اتكتب.', 'No Gemini key is stored, so nothing was written.');
    } else {
      try {
        const out = await ai.merchantReply({
          message: enquiry,
          merchant: statement.merchant.name,
          facts: { counts: statement.counts, money: statement.money },
          locale: req.locale === 'en' ? 'en' : 'ar'
        });
        draft.text = out.text;
        draft.notice = bi(req.locale, 'الرد من أرقام كشفه. راجعه قبل ما تبعته.', 'The reply comes from his statement. Review it before sending.');
      } catch (err) {
        console.error('[ship-ai-reply]', err.code || '', err.message);
        draft.notice = err.code === 'NO_GEMINI_KEY'
          ? bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش رد اتكتب.', 'No Gemini key is stored, so nothing was written.')
          : bi(req.locale, 'تعذّر الحصول على رد من Gemini. جرّب تاني.', 'Gemini did not answer. Try again.');
      }
    }
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: statement.merchant.name,
        active: 'merchants',
        subtitle: bi(req.locale, 'كشف حسابه من شحناته', 'His statement, computed from his parcels'),
        body: merchantViews.merchantPage(ctx, { statement, unassigned, draft, enquiry })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/merchants/:id/assign', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.ship.merchants')) return denied(res);
    shipMerchants.assignShipment({ tenantId: req.tenant.id, shipmentId: String(req.body.shipment_id || ''), merchantId: req.params.id });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتربطت الشحنة بالتاجر.', 'Parcel attached to the merchant.') });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, `/ship/merchants/${encodeURIComponent(req.params.id)}`);
});

router.get('/shipments/:id/history', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const shipment = shipping.shipmentById(req.tenant.id, req.params.id);
    if (!shipment) {
      return errorView.send(res, 404, {
        titleAr: 'الشحنة مش موجودة',
        titleEn: 'Shipment not found',
        messageAr: 'مفيش شحنة بالرقم ده في حسابك.',
        messageEn: 'No shipment with that id in this account.'
      });
    }
    const lifecycle = require('../services/shipLifecycle');
    const rows = lifecycle.history(req.tenant.id, shipment.id);
    const chain = lifecycle.verifyChain(req.tenant.id, shipment.id);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'سجل حالة الشحنة', 'Shipment transition log'),
        active: 'desk',
        subtitle: bi(req.locale, 'مين غيّر الحالة وامتى وليه', 'Who moved it, when and why'),
        body: views.historyPage(ctx, { shipment, rows, chain })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/couriers', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const ctx = await page.ctxFor(req);
    // The PIN hash never leaves the server, not even into a template.
    const rows = couriers.list(req.tenant.id).map((row) => ({ ...row, has_login: !!row.pin_hash, pin_hash: undefined }));
    const rounds = rows.map((courier) => couriers.round({ tenantId: req.tenant.id, courierId: courier.id }));
    const unassigned = shipping
      .listShipments(req.tenant.id)
      .filter((row) => !row.courier_id && !['delivered', 'cancelled', 'returned'].includes(row.status));
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'المناديب', 'Couriers'),
        active: 'couriers',
        subtitle: bi(req.locale, 'كل مندوب وشحناته وفلوسه', "Every courier, his round and his money"),
        body: courierViews.couriersPage(ctx, { couriers: rows, rounds, unassigned })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/couriers', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    couriers.save({ tenantId: req.tenant.id, data: req.body });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم إضافة المندوب.', 'Courier added.') });
    return res.redirect(303, '/ship/couriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/couriers');
  }
});

router.post('/couriers/:id/login', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const disabled = String(req.body.status || '') === 'disabled';
    await couriers.setLogin({
      tenantId: req.tenant.id,
      courierId: req.params.id,
      phone: req.body.phone,
      pin: req.body.pin,
      status: disabled ? 'disabled' : 'active'
    });
    http.setFlash(res, {
      type: 'ok',
      message: disabled
        ? bi(req.locale, 'اتوقف دخول المندوب للبوابة.', 'Courier portal sign-in is disabled.')
        : bi(req.locale, 'المندوب يقدر يدخل بوابة المندوب بالرقم والرمز.', 'The courier can sign in with the phone and PIN.')
    });
    return res.redirect(303, '/ship/couriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/couriers');
  }
});

router.post('/couriers/:id/assign', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    couriers.assign({ tenantId: req.tenant.id, shipmentId: req.body.shipment_id, courierId: req.params.id });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم تسليم الشحنة للمندوب.', 'Shipment assigned to the courier.') });
    return res.redirect(303, '/ship/couriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/couriers');
  }
});

router.post('/zones', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.settings')) return denied(res);
    shipping.saveZone({ tenantId: req.tenant.id, data: req.body, actor: req.user, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم حفظ المنطقة.', 'Zone saved.') });
    return res.redirect(303, '/ship');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship');
  }
});

router.post('/zones/:id', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.settings')) return denied(res);
    shipping.saveZone({ tenantId: req.tenant.id, zoneId: req.params.id, data: req.body, actor: req.user, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم تحديث المنطقة.', 'Zone updated.') });
    return res.redirect(303, '/ship');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, `/ship?zone=${encodeURIComponent(req.params.id)}`);
  }
});

router.post('/zones/:id/delete', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.settings')) return denied(res);
    shipping.deleteZone({ tenantId: req.tenant.id, zoneId: req.params.id, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم حذف المنطقة.', 'Zone deleted.') });
    return res.redirect(303, '/ship');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship');
  }
});

router.post('/carriers/:code', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const saved = carriers.saveConnection({
      tenantId: req.tenant.id,
      carrier: req.params.code,
      apiKey: req.body.api_key,
      environment: req.body.environment,
      zoneId: req.body.zone_id,
      packageSize: req.body.package_size,
      actor: req.user,
      req
    });
    const envName = saved.environment === 'staging' ? bi(req.locale, 'بيئة الاختبار', 'the sandbox') : bi(req.locale, 'الإنتاج', 'production');
    http.setFlash(res, {
      type: 'ok',
      message: saved.environment_changed
        ? bi(req.locale, `اتغيرت البيئة لـ${envName}. اختبر الاتصال تاني على البيئة الجديدة قبل ما الحالة تتغير.`, `The environment changed to ${envName}. Test the connection again on it before the status changes.`)
        : bi(req.locale, 'المفتاح اتخزن مشفّر. اختبر الاتصال عشان الحالة تتغير.', 'The key is stored encrypted. Test the connection to change the status.')
    });
    return res.redirect(303, '/ship#carriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/carriers/:code/test', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const result = await carriers.testConnection({ tenantId: req.tenant.id, carrier: req.params.code, actor: req.user, req });
    http.setFlash(res, {
      type: result.ok ? 'ok' : 'error',
      message: result.ok
        ? (result.cities !== undefined && result.cities !== null
          ? bi(req.locale, `الاتصال ناجح: الشركة قبلت المفتاح وردّت بعدد ${result.cities} مدينة.`, `Connected: the carrier accepted the key and answered with ${result.cities} cities.`)
          : bi(req.locale, `الاتصال ناجح: الشركة ردّت بعدد ${result.governorates ?? '—'} محافظة.`, `Connected: the carrier answered with ${result.governorates ?? '—'} governorates.`))
        : bi(req.locale, `الاتصال فشل: ${result.error || 'خطأ غير معروف'}`, `The connection failed: ${result.error || 'unknown error'}`)
    });
    return res.redirect(303, '/ship#carriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/shipments/from-order', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const number = String(req.body.order_number || '').trim();
    const order = shipping.orderByNumber(req.tenant.id, number);
    if (!order) throw new Error('مفيش طلب بالرقم ده — no order with that number');
    const shipment = await carriers.createShipment({
      tenantId: req.tenant.id,
      carrier: String(req.body.carrier || 'shipblu'),
      orderId: order.id,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, `اتعملت الشحنة، بوليصة ${shipment.tracking_number}`, `Shipment created, waybill ${shipment.tracking_number}`) });
    return res.redirect(303, `/ship/waybills/${encodeURIComponent(shipment.id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/shipments/:id/sync', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.orders')) return denied(res);
    const result = await carriers.syncShipment({ tenantId: req.tenant.id, shipmentId: req.params.id, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, `حالة الشحنة عند الشركة: ${result.shipment.status}`, `Carrier status: ${result.shipment.status}`) });
    return res.redirect(303, `/app/store/orders/${encodeURIComponent(result.shipment.order_id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship');
  }
});

router.post('/shipments/:id/label', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const result = await carriers.fetchLabel({ tenantId: req.tenant.id, shipmentId: req.params.id, req });
    if (!result.ok) {
      http.setFlash(res, { type: 'error', message: bi(req.locale, `الشركة مردّتش بوليصة: ${result.error}`, `The carrier returned no label: ${result.error}`) });
    } else {
      http.setFlash(res, { type: 'ok', message: bi(req.locale, `نزلت بوليصة الشركة (${Math.round(result.bytes / 1024)} كيلوبايت).`, `The carrier's own label was downloaded (${Math.round(result.bytes / 1024)} KB).`) });
    }
    return res.redirect(303, '/ship#carriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/carriers/:carrier/webhook/prepare', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const base = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const result = carrierWebhooks.prepareManual({ tenantId: req.tenant.id, carrier: req.params.carrier, baseUrl: base });
    const ctx = await page.ctxFor(req);
    const carrierRow = carriers.listConnections(req.tenant.id).find((entry) => entry.carrier === req.params.carrier) || {};
    // The secret is in this response body and nowhere else, so it must not sit
    // in a cache.
    res.setHeader('Cache-Control', 'no-store');
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'الـwebhook', 'Webhook'),
        active: 'settings',
        subtitle: bi(req.locale, 'العنوان والسر اللي بيتحطوا عند الشركة', 'The address and secret to set at the carrier'),
        body: views.webhookSecretPage(ctx, {
          carrier: req.params.carrier,
          carrierName: carrierRow.name_ar || carrierRow.name || req.params.carrier,
          endpoint: result.endpoint,
          headerName: result.headerName,
          secret: result.secret,
          rotated: result.rotated
        })
      })
    );
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/carriers/:carrier/webhook', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const base = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const result = await carrierWebhooks.register({ tenantId: req.tenant.id, carrier: req.params.carrier, baseUrl: base, req });
    http.setFlash(
      res,
      result.ok
        ? { type: 'ok', message: bi(req.locale, 'اتسجّل الـwebhook عند الشركة.', 'The webhook was registered with the carrier.') }
        : { type: 'error', message: bi(req.locale, `الشركة رفضت التسجيل: ${result.error}`, `The carrier refused the registration: ${result.error}`) }
    );
    return res.redirect(303, '/ship#carriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/carriers/:carrier/coverage', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const result = await carriers.importCoverage({
      tenantId: req.tenant.id,
      carrier: req.params.carrier,
      req,
      governorateId: req.body.governorate_id || null
    });
    http.setFlash(res, {
      type: 'ok',
      message: bi(
        req.locale,
        `اتقرأت تغطية الشركة: ${result.rows} منطقة في ${result.governorates} محافظة.`,
        `The carrier's coverage was read: ${result.rows} zones across ${result.governorates} governorates.`
      )
    });
    return res.redirect(303, '/ship#carriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.get('/settlements', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const ctx = await page.ctxFor(req);
    const list = settlements.list(req.tenant.id);
    const open = req.query.settlement ? settlements.detail(req.tenant.id, req.query.settlement) : null;
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'التسويات', 'Settlements'),
        active: 'settlements',
        subtitle: bi(req.locale, 'التحصيل عند الاستلام ومطابقته مع تحويل الشركة', 'Cash on delivery, reconciled against the carrier transfer'),
        body: views.settlementsPage(ctx, { list, open })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/settlements', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const created = settlements.build({
      tenantId: req.tenant.id,
      carrier: String(req.body.carrier || 'shipblu'),
      from: req.body.from || null,
      to: req.body.to || null,
      expectedDate: req.body.expected_date || null,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, `اتعملت تسوية ${created.number}: ${created.shipments_count} شحنة، صافي مستحق ${created.net_due} ج.م.`, `Statement ${created.number} built: ${created.shipments_count} shipments, net due ${created.net_due} EGP.`) });
    return res.redirect(303, `/ship/settlements?settlement=${encodeURIComponent(created.id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/settlements');
  }
});

router.post('/settlements/:id/transfer', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    settlements.recordTransfer({
      tenantId: req.tenant.id,
      id: req.params.id,
      amount: req.body.amount,
      reference: req.body.reference,
      transferredAt: req.body.transferred_at || null,
      notes: req.body.notes || null,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتسجل التحويل والفرق.', 'The transfer and its difference were recorded.') });
    return res.redirect(303, `/ship/settlements?settlement=${encodeURIComponent(req.params.id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, `/ship/settlements?settlement=${encodeURIComponent(req.params.id)}`);
  }
});

router.get('/settlements/:id/export', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const body = settlements.csv(req.tenant.id, req.params.id);
    if (!body) return errorView.send(res, 404, { titleAr: 'التسوية مش موجودة', titleEn: 'Settlement not found', messageAr: 'مش موجودة.', messageEn: 'That statement does not exist.' });
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="settlement-${req.params.id}.csv"`);
    return res.send(body);
  } catch (err) {
    return next(err);
  }
});

// ── البوليصة: the paper the courier takes away ─────────────────────────────
function canPrintWaybill(req) {
  // The desk prints its own paper; a merchant prints the parcel on his order.
  return rbac.can(req, 'app.shipping.carriers') || rbac.can(req, 'app.shipping.create') || rbac.can(req, 'app.store.orders');
}

function waybillSize(raw) {
  return String(raw || '') === 'label' ? 'label' : 'a4';
}

router.get('/waybills', async (req, res, next) => {
  try {
    if (!canPrintWaybill(req)) return denied(res);
    const raw = req.query.ids;
    const ids = (Array.isArray(raw) ? raw : String(raw || '').split(',')).map((value) => String(value || '').trim()).filter(Boolean);
    const courierId = String(req.query.courier || '').trim() || null;
    const docs = shipping.waybillDocs(req.tenant.id, { ids, courierId });
    if (!docs.length) {
      http.setFlash(res, { type: 'error', message: bi(req.locale, 'اختار شحنة واحدة على الأقل، أو مندوب عنده شحنات.', 'Pick at least one parcel, or a courier who is carrying some.') });
      return res.redirect(303, '/ship');
    }
    const branding = require('../services/tenants').branding(req.tenant.id);
    return res.type('html').send(
      printViews.waybill({
        locale: req.locale,
        tenantId: req.tenant.id,
        branding,
        docs,
        size: waybillSize(req.query.size),
        title: bi(req.locale, `${docs.length} بوليصات`, `${docs.length} waybills`)
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/waybills/:id', async (req, res, next) => {
  try {
    if (!canPrintWaybill(req)) return denied(res);
    const doc = shipping.waybillDoc(req.tenant.id, req.params.id);
    if (!doc) {
      return errorView.send(res, 404, {
        titleAr: 'الشحنة مش موجودة',
        titleEn: 'Shipment not found',
        messageAr: 'الشحنة مش موجودة.',
        messageEn: 'That shipment does not exist.'
      });
    }
    return res.type('html').send(
      printViews.waybill({
        locale: req.locale,
        tenantId: req.tenant.id,
        branding: require('../services/tenants').branding(req.tenant.id),
        docs: [doc],
        size: waybillSize(req.query.size),
        title: doc.shipment.tracking_number || 'waybill'
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/shipments', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.orders')) return denied(res);
    const shipment = shipping.createShipment({ tenantId: req.tenant.id, orderId: String(req.body.order_id || ''), data: req.body, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتعملت الشحنة.', 'Shipment created.') });
    return res.redirect(303, `/app/store/orders/${encodeURIComponent(shipment.order_id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, `/app/store/orders/${encodeURIComponent(String(req.body.order_id || ''))}`);
  }
});

router.post('/shipments/:id/status', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.orders')) return denied(res);
    const shipment = shipping.setShipmentStatus({
      tenantId: req.tenant.id,
      shipmentId: req.params.id,
      status: String(req.body.status || ''),
      note: req.body.note,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتحدثت حالة الشحنة والطلب مع بعض.', 'Shipment and order status updated together.') });
    return res.redirect(303, `/app/store/orders/${encodeURIComponent(shipment.order_id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship');
  }
});

router.use(require('./shippingDashboard'));
router.use(require('./shippingReturns'));

module.exports = router;
