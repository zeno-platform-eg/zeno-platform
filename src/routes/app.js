'use strict';
/** Tenant workspace pages. Every read/write is an /api/v1 call. */
const express = require('express');
const api = require('../core/internalApi');
const http = require('../core/http');
const sessions = require('../core/sessions');
const views = require('../views/app');
const publicViews = require('../views/public');
const errorView = require('../views/error');
const page = require('./pageContext');
const { t, bi } = require('../core/i18n');
const { esc } = require('../views/layout');

const router = express.Router();

router.use(sessions.load('app'));
router.use((req, res, next) => {
  req.flash = http.readFlash(req, res);
  req.csrf = req.session ? req.session.csrfToken : '';
  next();
});

router.get('/login', async (req, res, next) => {
  try {
    const identity = await page.me(req);
    if (identity && identity.tenant) return res.redirect(req.pathTenant ? `/${req.pathTenant.slug}/app` : '/app');
    const brandRes = await api.get(req, '/api/v1/public/brand');
    const csrf = http.publicCsrf(req, res);
    if (req.pathTenant) {
      const tenantsService = require('../services/tenants');
      return res.type('html').send(
        publicViews.tenantLoginPage({
          locale: req.locale,
          tenant: req.pathTenant,
          branding: tenantsService.branding(req.pathTenant.id),
          csrf,
          next: String(req.query.next || ''),
          action: req.originalUrl.split('?')[0]
        })
      );
    }
    res.type('html').send(
      publicViews.loginPage({ locale: req.locale, brand: brandRes.body.brand, surface: 'app', csrf })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    if (!http.verifyPublicCsrf(req)) {
      return errorView.send(res, 403, {
        titleAr: 'طلب غير صالح',
        titleEn: 'Invalid request',
        messageAr: 'أعد تحميل صفحة الدخول وحاول تاني.',
        messageEn: 'Reload the sign-in page and try again.'
      });
    }
    const result = await api.post(req, '/api/v1/auth/login', {
      email: req.body.email,
      password: req.body.password,
      surface: 'app'
    });
    if (result.status !== 200) {
      if (result.status === 429) return http.tooMany(res, 60);
      const brandRes = await api.get(req, '/api/v1/public/brand');
      const csrf = http.publicCsrf(req, res);
      const err = result.body && result.body.error ? result.body.error : {};
      if (req.pathTenant) {
        const tenantsService = require('../services/tenants');
        return res.status(401).type('html').send(
          publicViews.tenantLoginPage({
            locale: req.locale,
            tenant: req.pathTenant,
            branding: tenantsService.branding(req.pathTenant.id),
            csrf: http.publicCsrf(req, res),
            email: String(req.body.email || ''),
            action: req.originalUrl.split('?')[0],
            error: (req.locale === 'en' ? err.message : err.message_ar) || (req.locale === 'en' ? 'Incorrect email or password.' : 'البريد أو كلمة المرور غير صحيحة.')
          })
        );
      }
      return res.status(401).type('html').send(
        publicViews.loginPage({
          locale: req.locale,
          brand: brandRes.body.brand,
          surface: 'app',
          email: String(req.body.email || ''),
          error: req.locale === 'en' ? err.message : err.message_ar,
          csrf
        })
      );
    }
    api.forwardCookies(result, res);
    return res.redirect(303, req.pathTenant ? `/${req.pathTenant.slug}/app` : '/app');
  } catch (err) {
    return next(err);
  }
});

router.post('/logout', async (req, res, next) => {
  try {
    if (req.session) {
      const result = await api.post(req, '/api/v1/auth/logout', {});
      api.forwardCookies(result, res);
    }
    sessions.clearSessionCookie(res, 'app');
    res.redirect(303, '/app/login');
  } catch (err) {
    next(err);
  }
});

// Media uploads carry the file as the raw body, so they mount before the
// form-body CSRF middleware and check their own header token.
router.use('/store', require('./storeMedia'));

router.use(page.pageCsrf);

router.use((req, res, next) => {
  if (!req.user || !req.tenant || !req.membership) return res.redirect('/app/login');
  // An account whose subscription has ended stays closed: the merchant sees what
  // happened and how to renew, and the workspace itself is not rendered.
  const subsService = require('../services/subscriptions');
  const sub = subsService.currentForTenant(req.tenant.id);
  const ended = sub && (sub.status === 'expired' || sub.status === 'suspended');
  const stillOpen = ['/app/subscription', '/app/logout', '/app/login'];
  if (ended && !stillOpen.some((p) => req.path === p || req.path.startsWith(`${p}/`))) {
    return page.ctxFor(req).then((ctx) => {
      res.status(402).type('html').send(views.subscriptionEndedPage(ctx, { tenant: req.tenant, subscription: sub }));
    }).catch(next);
  }
  // A payment lock closes the workspace until the date the Founder set. It lifts
  // by itself when that date passes; the subscription screens stay reachable so
  // the merchant can see why and ask to settle.
  const lockUntil = req.tenant && req.tenant.payment_lock_until;
  if (lockUntil && new Date(lockUntil).getTime() > Date.now()) {
    const open = ['/app/subscription', '/app/logout', '/app/login'];
    if (!open.some((p) => req.path === p || req.path.startsWith(`${p}/`))) {
      return page
        .ctxFor(req)
        .then((ctx) => {
          res.status(402).type('html').send(views.paymentLockPage(ctx, { tenant: req.tenant, until: lockUntil }));
        })
        .catch(next);
    }
  }

  // Module entitlement, enforced where the data is: a route belonging to a
  // module this tenant does not hold is refused, not merely missing from a menu.
  const modulesService = require('../services/modules');
  const fullPath = String(req.originalUrl || req.url || '').split('?')[0];
  const required = modulesService.routeModule(fullPath);
  if (required) {
    // A section can belong to more than one system (the shipping desk serves
    // the Seller system and the Ship system); holding any of them opens it.
    const needs = Array.isArray(required) ? required : [required];
    const held = modulesService.modulesFor(req.tenant.id);
    if (!needs.some((module) => held.includes(module))) {
      const names = { store: bi(req.locale, 'نظام المتجر', 'the Store system'), seller: bi(req.locale, 'نظام البيع', 'the Seller system'), ship: bi(req.locale, 'نظام الشحن', 'the Ship system') };
      const owners = needs.map((module) => names[module] || bi(req.locale, 'نظام تاني', 'another system'));
      return errorView.send(res, 403, {
        titleAr: 'القسم مش في اشتراكك',
        titleEn: 'This section is not in your subscription',
        messageAr: `القسم ده تابع لـ${owners.join(bi(req.locale, ' أو ', ' or '))}، وهو مش ضمن الاشتراك الحالي.`,
        messageEn: `This section belongs to ${owners.join(' or ')}, which is not part of your current subscription.`
      });
    }
  }
  // Person gate: the section is in the plan, but this account's role may not hold
  // it. The menu hides it and the route refuses it - the same answer either way.
  const rbacCore = require('../core/rbac');
  const PAGE_PERMISSION = [
    ['/app/users', 'app.users.manage'],
    ['/app/roles', 'app.users.manage'],
    ['/app/billing', 'app.billing.view'],
    ['/app/wallet', 'app.billing.view'],
    ['/app/reports', 'app.reports.view'],
    ['/app/store/settings', 'app.store.settings'],
    ['/app/store/products', 'app.store.products'],
    ['/app/store/orders', 'app.store.orders'],
    ['/app/inventory', 'app.inventory.view'],
    ['/app/pos', 'app.pos.view'],
    ['/app/company', 'app.company.manage'],
    ['/app/subscription', 'app.subscription.view'],
    ['/app/support', 'app.support.request']
  ];
  const needsPermission = PAGE_PERMISSION.find(([prefix]) => fullPath === prefix || fullPath.startsWith(`${prefix}/`));
  if (needsPermission && !rbacCore.can(req, needsPermission[1])) {
    try {
      require('../core/audit').log(req, {
        action: 'access.denied',
        entityType: 'permission',
        entityId: needsPermission[1],
        outcome: 'denied',
        meta: { permission: needsPermission[1], path: fullPath, role: req.membership ? req.membership.role_key : null }
      });
    } catch (err) { /* the refusal stands even if the trail cannot be written */ }
    return errorView.send(res, 403, {
      titleAr: 'مش من صلاحياتك',
      titleEn: 'Not in your permissions',
      messageAr: 'الشاشة دي مش ضمن صلاحياتك في الحساب. كلّم مالك الحساب لو محتاجها.',
      messageEn: 'This screen is not in your permissions. Ask the account owner if you need it.'
    });
  }

  // Plan gate: the section exists in this system, but this tenant's plan may not
  // include it. A Basic store never reaches a coupon screen it cannot use.
  const planSections = require('../services/plan-sections');
  const section = planSections.sectionFor(fullPath);
  // The plan decides for the owner; staff permissions are RBAC's own question and
  // are answered where they are enforced, not by redirecting them home.
  const isOwner = !req.membership || req.membership.role_key === 'owner';
  if (isOwner && req.method === 'GET' && section && planSections.simplePanel(req.tenant.id) && !planSections.simplePanelAllows(req.tenant.id, section)) {
    // A page the plan does not open sends the merchant home rather than to an
    // error page, with the reason in the flash.
    if (req.flash) req.flash('error', bi(req.locale, 'القسم ده مش ضمن باقتك الحالية. تقدر ترقّي من صفحة الاشتراك.', 'That section is not in your current plan. Upgrade from the subscription page.'));
    return res.redirect(303, '/app');
  }
  return next();
});

async function callPage(req, res, apiCall) {
  const result = await apiCall();
  if (result.status === 403) {
    errorView.send(res, 403, {
      titleAr: 'مش مسموح',
      titleEn: 'Not allowed',
      messageAr: (result.body && result.body.error && result.body.error.message_ar) || 'مش مسموح',
      messageEn: (result.body && result.body.error && result.body.error.message) || 'Not allowed'
    });
    return null;
  }
  return result;
}

function denied(res, result, fallback) {
  return errorView.send(res, result.status || 400, {
    titleAr: 'تعذر تحميل الصفحة',
    titleEn: 'Could not load the page',
    messageAr: (result.body && result.body.error && result.body.error.message_ar) || fallback,
    messageEn: (result.body && result.body.error && result.body.error.message) || 'Request failed'
  });
}

const SOON = {
  activity: {
    ar: 'سجل النشاطات', en: 'Activity log',
    introAr: 'كل حركة في المتجر: مين عملها، امتى، ومن أي شاشة، مع فلترة بالفترة والشخص والنوع.',
    introEn: 'Every action in the store: who did it, when, from which screen, with filters by period, person and type.',
    pointsAr: ['مين عمل إيه وامتى', 'فلترة بالفترة والمستخدم والنوع', 'تغييرات الأسعار والمخزون', 'تصدير السجل'],
    pointsEn: ['Who did what and when', 'Filters by period, user and type', 'Price and stock changes', 'Export the log']
  }
};

function soonHandler(key) {
  return async (req, res, next) => {
    try {
      const entry = SOON[key];
      const ctx = await page.ctxFor(req);
      const isEn = req.locale === 'en';
      res.type('html').send(
        views.page(ctx, {
          title: isEn ? entry.en : entry.ar,
          active: key,
          subtitle: bi(req.locale, 'قسم من خطة المتجر', 'A section of the store plan'),
          body: views.soonPage(ctx, {
            title: isEn ? entry.en : entry.ar,
            intro: isEn ? entry.introEn : entry.introAr,
            planned: isEn ? entry.pointsEn : entry.pointsAr
          })
        })
      );
    } catch (err) {
      next(err);
    }
  };
}

router.use('/inventory', require('./inventory'));

/**
 * The merchant's customers. A customer row exists because an order created it,
 * so the screen shows what those orders actually say and nothing invented.
 */
/**
 * The store categories: the list, how many products each holds, and the one
 * action that is safe on this screen — deleting an empty category.
 */
/**
 * The shop's returns: the documents that exist against its own orders.
 */
/**
 * Reports over a period: what sold, what it cost, what is left on the shelf.
 * The three downloads are built from the same numbers the screen shows.
 */
router.post('/reports/summary', async (req, res, next) => {
  try {
    const ai = require('../services/ai');
    const range = { from: String(req.body.from || ''), to: String(req.body.to || '') };
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store/reports', { query: range }));
    if (!result) return;
    const ctx = await page.ctxFor(req);
    const storeViews = require('../views/storeAdmin');
    let summary = '';
    let summaryError = '';
    if (!ai.available()) {
      summaryError = bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش ملخص اتكتب.', 'No Gemini key is stored, so no summary was written.');
    } else {
      try {
        const answer = await ai.summarizeSales({
          from: range.from || (result.body.range && result.body.range.from) || '',
          to: range.to || (result.body.range && result.body.range.to) || '',
          figures: result.body.sales || {},
          storeName: (result.body && result.body.store_name) || '',
          locale: req.locale === 'en' ? 'en' : 'ar'
        });
        summary = answer.text;
      } catch (err) {
        summaryError = err.code === 'NO_GEMINI_KEY'
          ? bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش ملخص اتكتب.', 'No Gemini key is stored, so no summary was written.')
          : bi(req.locale, 'تعذّر الحصول على رد من Gemini. جرّب تاني.', 'Gemini did not answer. Try again.');
      }
    }
    res.type('html').send(
      views.page(ctx, {
        title: bi(req.locale, 'التقارير والتحليلات', 'Reports'),
        active: 'reports',
        subtitle: esc(bi(req.locale, 'المبيعات والربح والمخزون على فترة تختارها.', 'Sales, profit and stock over a period you choose.')),
        body: storeViews.reportsPage(ctx, { sales: result.body.sales, stock: result.body.stock, range, summary, summaryError })
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/reports', async (req, res, next) => {
  try {
    const range = { from: String(req.query.from || ''), to: String(req.query.to || '') };
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store/reports', { query: range }));
    if (!result) return;
    const ctx = await page.ctxFor(req);
    const storeViews = require('../views/storeAdmin');
    res.type('html').send(
      views.page(ctx, {
        title: bi(req.locale, 'التقارير والتحليلات', 'Reports'),
        active: 'reports',
        subtitle: esc(bi(req.locale, 'المبيعات والربح والمخزون على فترة تختارها.', 'Sales, profit and stock over a period you choose.')),
        body: storeViews.reportsPage(ctx, { sales: result.body.sales, stock: result.body.stock, range })
      })
    );
  } catch (err) {
    next(err);
  }
});

for (const format of ['xlsx', 'csv', 'pdf']) {
  router.get(`/reports/export.${format}`, async (req, res, next) => {
    try {
      const range = { from: String(req.query.from || ''), to: String(req.query.to || '') };
      const result = await api.get(req, '/api/v1/tenant/store/reports', { query: range });
      if (result.status !== 200) {
        return errorView.send(res, result.status, {
          titleAr: 'تعذر تجهيز التقرير',
          titleEn: 'The report could not be prepared',
          messageAr: 'حصل خطأ وإحنا بنجهز التقرير.',
          messageEn: 'Something went wrong preparing the report.'
        });
      }
      const ctx = await page.ctxFor(req);
      const files = require('../services/reportFiles');
      const name = `zeno-report-${range.from || 'all'}-${range.to || 'now'}`;
      if (format === 'xlsx') {
        const buffer = await files.workbook({ locale: req.locale, sales: result.body.sales, stock: result.body.stock });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
        return res.send(buffer);
      }
      if (format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
        return res.send(files.csv({ locale: req.locale, sales: result.body.sales, stock: result.body.stock }));
      }
      try {
        const pdf = await files.pdf({ locale: req.locale, ctx, sales: result.body.sales, stock: result.body.stock, range });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`);
        return res.send(pdf);
      } catch (err) {
        // A machine without Chrome cannot render a PDF. Rather than fail, the
        // report opens as a printable page and the browser's own "save as PDF"
        // does it — the line at the top says exactly that.
        if (err && err.code === 'no_chrome') {
          res.type('html');
          return res.send(`<!doctype html><html lang="${req.locale}" dir="${req.locale === 'en' ? 'ltr' : 'rtl'}"><head><meta charset="utf-8"><title>${esc(bi(req.locale, 'تقرير', 'Report'))}</title><link rel="stylesheet" href="/assets/print.css"></head><body class="print"><div class="print-actions"><button type="button" onclick="window.print()">${esc(bi(req.locale, 'طباعة', 'Print'))}</button></div><p class="print-small" style="padding:8px 12px">${esc(bi(req.locale, 'السيرفر مش عليه محرّك PDF، فالتقرير بيتطبع من المتصفح: اختار «حفظ كـ PDF».', 'This server has no PDF renderer, so the report prints from the browser: choose "Save as PDF".'))}</p><div class="print-sheet">${require('../views/storeAdmin').reportsPage(ctx, { sales: result.body.sales, stock: result.body.stock, range })}</div></body></html>`);
        }
        throw err;
      }
    } catch (err) {
      return next(err);
    }
  });
}

router.get('/returns', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store/returns'));
    if (!result) return;
    const ctx = await page.ctxFor(req);
    const storeViews = require('../views/storeAdmin');
    res.type('html').send(
      views.page(ctx, {
        title: bi(req.locale, 'المرتجعات', 'Returns'),
        active: 'returns',
        subtitle: esc(bi(req.locale, 'كل مرتجع على طلبات متجرك وحالته.', 'Every return on your shop orders and where it stands.')),
        body: storeViews.returnsPage(ctx, { rows: result.body.data || [] })
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/categories', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store'));
    if (!result) return;
    const ctx = await page.ctxFor(req);
    const storeViews = require('../views/storeAdmin');
    res.type('html').send(
      views.page(ctx, {
        title: bi(req.locale, 'التصنيفات', 'Categories'),
        active: 'categories',
        subtitle: esc(bi(req.locale, 'تصنيفات متجرك وعدد المنتجات في كل واحد.', 'Your store categories and how many products each holds.')),
        body: storeViews.categoriesPage(ctx, {
          rows: result.body.categories || [],
          canManage: page.can(ctx.me, 'app.store.products')
        })
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/categories', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/store/categories', { name: req.body.name }));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? bi(req.locale, 'تمت إضافة التصنيف.', 'Category added.') : (result.body.error && result.body.error.message_ar) || 'تعذر حفظ التصنيف'
    });
    res.redirect(303, '/app/categories');
  } catch (err) {
    next(err);
  }
});

router.post('/categories/:id/delete', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.call(req, 'DELETE', `/api/v1/tenant/store/categories/${encodeURIComponent(req.params.id)}`));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400
        ? bi(req.locale, 'اتحذف التصنيف.', 'The category is deleted.')
        : (result.body.error && result.body.error.message_ar) || 'تعذر حذف التصنيف'
    });
    res.redirect(303, '/app/categories');
  } catch (err) {
    next(err);
  }
});

// ── The customer inbox ─────────────────────────────────────────────────────
router.get('/inbox', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const inbox = require('../services/inbox');
    res.type('html').send(
      views.page(ctx, {
        title: bi(req.locale, 'صندوق الرسائل', 'Inbox'),
        active: 'inbox',
        subtitle: bi(req.locale, 'محادثات العملاء والرد عليها.', "Your customers' conversations, and your replies."),
        body: views.inboxPage(ctx, { threads: inbox.listThreads(req.tenant.id), unread: inbox.unreadTotal(req.tenant.id) })
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/inbox/:id', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const inbox = require('../services/inbox');
    const thread = inbox.thread(req.tenant.id, req.params.id);
    if (!thread) {
      return errorView.send(res, 404, { titleAr: 'المحادثة مش موجودة', titleEn: 'Conversation not found', messageAr: 'المحادثة مش موجودة.', messageEn: 'That conversation does not exist.' });
    }
    inbox.markRead(req.tenant.id, thread.id);
    res.type('html').send(
      views.page(ctx, {
        title: thread.customer_name,
        active: 'inbox',
        subtitle: bi(req.locale, 'محادثة عميل', 'A customer conversation'),
        body: views.threadPage(ctx, { thread: inbox.thread(req.tenant.id, thread.id), draft: String(req.query.draft || ''), error: String(req.query.error || '') })
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/inbox/:id/reply', async (req, res, next) => {
  try {
    const inbox = require('../services/inbox');
    const body = String(req.body.body || '').trim();
    if (!body) return res.redirect(303, `/app/inbox/${encodeURIComponent(req.params.id)}`);
    inbox.addOutbound({ tenantId: req.tenant.id, threadId: req.params.id, body, authorName: req.tenant.name });
    res.redirect(303, `/app/inbox/${encodeURIComponent(req.params.id)}`);
  } catch (err) {
    next(err);
  }
});

router.post('/inbox/:id/ai-reply', async (req, res, next) => {
  try {
    const ai = require('../services/ai');
    const inbox = require('../services/inbox');
    const thread = inbox.thread(req.tenant.id, req.params.id);
    if (!thread) {
      return errorView.send(res, 404, { titleAr: 'المحادثة مش موجودة', titleEn: 'Conversation not found', messageAr: 'المحادثة مش موجودة.', messageEn: 'That conversation does not exist.' });
    }
    const lastInbound = [...(thread.messages || [])].reverse().find((m) => m.direction === 'in');
    const ctx = await page.ctxFor(req);
    if (!ai.available()) {
      return res.type('html').send(
        views.page(ctx, {
          title: thread.customer_name,
          active: 'inbox',
          body: views.threadPage(ctx, { thread, error: bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش رد اتكتب.', 'No Gemini key is stored, so nothing was written.') })
        })
      );
    }
    if (!lastInbound) {
      return res.redirect(303, `/app/inbox/${encodeURIComponent(thread.id)}`);
    }
    let answer;
    try {
      answer = await ai.suggestReply({
        message: lastInbound.body,
        order: null,
        storeName: req.tenant.name,
        locale: req.locale === 'en' ? 'en' : 'ar'
      });
    } catch (err) {
      return res.type('html').send(
        views.page(ctx, {
          title: thread.customer_name,
          active: 'inbox',
          body: views.threadPage(ctx, { thread, error: bi(req.locale, 'تعذّر الحصول على رد من Gemini. جرّب تاني.', 'Gemini did not answer. Try again.') })
        })
      );
    }
    // The written reply goes into the conversation as the merchant's message.
    inbox.addOutbound({ tenantId: req.tenant.id, threadId: thread.id, body: answer.text, authorName: req.tenant.name });
    res.redirect(303, `/app/inbox/${encodeURIComponent(thread.id)}`);
  } catch (err) {
    next(err);
  }
});

router.get('/customers', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const result = await callPage(req, res, () =>
      api.get(req, '/api/v1/tenant/store/customers', { query: q ? { q } : {} })
    );
    if (!result) return;
    const ctx = await page.ctxFor(req);
    const storeViews = require('../views/storeAdmin');
    res.type('html').send(
      views.page(ctx, {
        title: bi(req.locale, 'العملاء', 'Customers'),
        active: 'customers',
        subtitle: esc(bi(req.locale, 'كل عميل طلباته واللي اشتراه، من الطلبات نفسها.', "Every customer's orders and what they bought, counted from the orders themselves.")),
        body: storeViews.customersPage(ctx, {
          rows: result.body.data,
          summary: result.body.summary,
          filters: { q }
        })
      })
    );
  } catch (err) {
    next(err);
  }
});

/**
 * The merchant's books: what sold, what it cost, what is in hand and what is
 * still with the carriers, all read from the posted journals.
 */
router.get('/wallet', async (req, res, next) => {
  try {
    const range = { from: String(req.query.from || ''), to: String(req.query.to || '') };
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store/wallet', { query: range }));
    if (!result) return;
    const ctx = await page.ctxFor(req);
    const storeViews = require('../views/storeAdmin');
    res.type('html').send(
      views.page(ctx, {
        title: bi(req.locale, 'المحفظة المالية', 'Wallet'),
        active: 'wallet',
        subtitle: esc(bi(req.locale, 'القيد المزدوج: قائمة الدخل والميزانية وحركة الكاش وميزان المراجعة.', 'Double entry: income statement, balance sheet, cash flow and trial balance.')),
        body: storeViews.walletPage(ctx, {
          summary: result.body.summary,
          income: result.body.income,
          sheet: result.body.sheet,
          flow: result.body.flow,
          trial: result.body.trial,
          range: result.body.range
        })
      })
    );
  } catch (err) {
    next(err);
  }
});

for (const key of Object.keys(SOON)) router.get(`/${key}`, soonHandler(key));

router.use('/pos', require('./pos'));
router.use('/store', require('./storeAdmin'));
router.use('/shipping', require('./shipping'));

router.post('/stop-impersonation', async (req, res, next) => {
  try {
    const tenantId = req.tenant ? req.tenant.id : null;
    sessions.destroySession(req, res, 'app');
    if (tenantId) return res.redirect(303, `/control/tenants/${tenantId}`);
    return res.redirect(303, '/control');
  } catch (err) {
    return next(err);
  }
});

router.post('/request-system', async (req, res, next) => {
  try {
    const registration = require('../services/registration');
    const result = registration.requestSystemForUser({
      user: req.user,
      system: req.body.system,
      plan: req.body.plan,
      link: req.body.link,
      note: req.body.note
    });
    http.setFlash(res, result.ok
      ? { type: 'ok', message: bi(req.locale, 'طلب السيستم وصل. رقمه ' + result.reference + '، وفريق زينو هيراجعه.', 'Your system request is in. Its reference is ' + result.reference + ', and the ZENO team will review it.') }
      : result.reason === 'pending'
        ? { type: 'error', message: bi(req.locale, 'فيه طلب مفتوح بالفعل برقم ' + (result.reference || '') + '.', 'There is already an open request' + (result.reference ? ', ' + result.reference : '') + '.') }
        : { type: 'error', message: bi(req.locale, 'اختار النظام المطلوب الأول.', 'Choose the system you want first.') });
    return res.redirect(303, '/app/account#request-system');
  } catch (err) {
    return next(err);
  }
});

router.get('/account', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const tenantsService = require('../services/tenants');
    const plansRes = await api.get(req, '/api/v1/plans');
    res.type('html').send(
      views.accountHome(ctx, {
        systems: tenantsService.forUser(req.user.id),
        invoices: tenantsService.invoicesForUser(req.user.id, 5),
        plans: plansRes.status === 200 ? plansRes.body.plans : []
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant'));
    if (!result) return;
    if (result.status !== 200) return denied(res, result, 'تعذر تحميل مساحة العمل');
    const ctx = await page.ctxFor(req);
    const storeResult = await api.get(req, '/api/v1/tenant/store');
    // Store plans run the simple panel: the shop link, the count, the plan and
    // the three actions. The full workspace belongs to the higher plans.
    const planSections = require('../services/plan-sections');
    const holdsStore = Array.isArray(ctx.modules) && ctx.modules.includes('store');
    if (holdsStore && planSections.simplePanel(result.body.tenant.id)) {
      return res.type('html').send(
        views.storeSimplePanel(ctx, {
          store: storeResult && storeResult.status === 200 ? storeResult.body : null,
          tenant: result.body.tenant,
          branding: result.body.branding,
          subscription: result.body.subscription,
          notifications: result.body.notifications
        })
      );
    }
    res.type('html').send(
      views.dashboard(ctx, {
        store: storeResult && storeResult.status === 200 ? storeResult.body : null,
        tenant: result.body.tenant,
        branding: result.body.branding,
        subscription: result.body.subscription,
        entitlements: result.body.entitlements,
        members: result.body.members,
        notifications: result.body.notifications
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/subscription/renew', async (req, res, next) => {
  try {
    const notifications = require('../services/notifications');
    const db = require('../db');
    const founder = db.get("SELECT id FROM users WHERE is_platform = 1 AND platform_role = 'super_admin'");
    if (founder) {
      notifications.notify({
        userId: founder.id,
        tenantId: req.tenant.id,
        templateKey: 'renewal.requested',
        locale: 'ar',
        vars: { company: req.tenant.name, owner: (req.user && req.user.full_name) || '' }
      });
    }
    http.setFlash(res, {
      type: 'ok',
      message: bi(req.locale, 'طلب التجديد وصل لفريق زينو. هيتواصلوا معاك على رقمك.', 'Your renewal request reached the ZENO team. They will contact you on your number.')
    });
    res.redirect(303, '/app/subscription');
  } catch (err) {
    next(err);
  }
});

router.get('/support', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const support = require('../services/support');
    res.type('html').send(views.supportPage(ctx, { tickets: support.listForTenant(req.tenant.id) }));
  } catch (err) { next(err); }
});

router.post('/support', async (req, res, next) => {
  try {
    const support = require('../services/support');
    try {
      const id = support.open({
        tenantId: req.tenant.id,
        userId: req.user ? req.user.id : null,
        subject: req.body.subject,
        body: req.body.body,
        authorName: (req.user && req.user.full_name) || ''
      });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'التذكرة وصلت لفريق زينو.', 'Your ticket reached the ZENO team.') });
      return res.redirect(303, `/app/support/${id}`);
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
      return res.redirect(303, '/app/support');
    }
  } catch (err) { next(err); }
});

router.get('/support/:id', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const support = require('../services/support');
    const thread = support.threadFor(req.tenant.id, req.params.id);
    if (!thread) return errorView.send(res, 404, { titleAr: 'مش موجودة', titleEn: 'Not found', messageAr: 'التذكرة دي مش موجودة.', messageEn: 'That ticket does not exist.' });
    res.type('html').send(views.supportPage(ctx, { thread }));
  } catch (err) { next(err); }
});

router.post('/support/:id', async (req, res, next) => {
  try {
    const support = require('../services/support');
    try {
      support.reply({ tenantId: req.tenant.id, ticketId: req.params.id, author: 'merchant', authorName: (req.user && req.user.full_name) || '', body: req.body.body });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    res.redirect(303, `/app/support/${req.params.id}`);
  } catch (err) { next(err); }
});

router.get('/about', async (req, res, next) => {
  try {
    const identity = await page.me(req);
    if (!identity) return res.redirect('/app/login');
    // Owner only: staff have no business knowing who supplies the system.
    if (!identity.role || identity.role !== 'owner') {
      return res.redirect('/app');
    }
    const ctx = await page.ctxFor(req, { identity });
    res.type('html').send(views.aboutSystem(ctx));
  } catch (err) {
    next(err);
  }
});

router.get('/password', async (req, res, next) => {
  try {
    const identity = await page.me(req);
    if (!identity) return res.redirect('/app/login');
    const ctx = await page.ctxFor(req, { identity });
    res.type('html').send(views.passwordPage(ctx, { errors: {} }));
  } catch (err) {
    next(err);
  }
});

router.post('/password', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, '/api/v1/auth/password', {
        current_password: req.body.current_password,
        new_password: req.body.new_password
      })
    );
    if (!result) return;
    if (result.status >= 400) {
      const identity = await page.me(req);
      const ctx = await page.ctxFor(req, { identity });
      const message = (result.body.error && result.body.error.message_ar) || 'تعذر تغيير كلمة المرور';
      return res
        .status(result.status)
        .type('html')
        .send(views.passwordPage(ctx, { errors: { form: message } }));
    }
    http.setFlash(res, { type: 'ok', message: 'تم تغيير كلمة المرور. أي جلسة تانية اتقفلت.' });
    return res.redirect(303, '/app/password');
  } catch (err) {
    next(err);
  }
});

router.get('/company', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant'));
    if (!result) return;
    const identity = await page.me(req);
    const ctx = await page.ctxFor(req, { identity, branding: result.body.branding });
    res.type('html').send(
      views.company(ctx, {
        tenant: result.body.tenant,
        branding: result.body.branding,
        canManage: page.can(identity, 'app.company.manage')
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/company', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.put(req, '/api/v1/tenant/branding', req.body));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? t(req.locale, 'flash.saved') : (result.body.error && result.body.error.message_ar) || 'تعذر الحفظ'
    });
    res.redirect(303, '/app/company');
  } catch (err) {
    next(err);
  }
});

router.get('/roles', async (req, res, next) => {
  try {
    const identity = await page.me(req);
    const ctx = await page.ctxFor(req, { identity });
    const roles = require('../services/roles');
    const members = require('../services/members');
    res.type('html').send(
      views.rolesPage(ctx, {
        roles: roles.all(req.tenant.id, ctx.modules),
        custom: roles.customRoles(req.tenant.id),
        groups: members.catalogue(req.tenant.id, ctx.modules),
        canManage: page.can(identity, 'app.users.manage')
      })
    );
  } catch (err) { next(err); }
});

router.post('/roles', async (req, res, next) => {
  try {
    if (!require('../core/rbac').can(req, 'app.users.manage')) {
      return errorView.send(res, 403, { titleAr: 'مش مسموح', titleEn: 'Not allowed', messageAr: 'مش من صلاحياتك تعمل أدوار.', messageEn: 'Building roles is not in your role.' });
    }
    const roles = require('../services/roles');
    const raw = req.body.permissions;
    const wanted = Array.isArray(raw) ? raw : raw ? [raw] : [];
    try {
      const key = roles.create({ tenantId: req.tenant.id, nameAr: req.body.name_ar, permissions: wanted, system: String(req.body.system || '').trim() || null });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الدور اتعمل.', 'The role was created.') });
      return res.redirect(303, `/app/roles/${key}`);
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
      return res.redirect(303, '/app/roles');
    }
  } catch (err) { next(err); }
});

router.get('/roles/:key', async (req, res, next) => {
  try {
    const identity = await page.me(req);
    const ctx = await page.ctxFor(req, { identity });
    const roles = require('../services/roles');
    const members = require('../services/members');
    const detail = roles.get(req.tenant.id, req.params.key);
    if (!detail) return errorView.send(res, 404, { titleAr: 'مش موجود', titleEn: 'Not found', messageAr: 'الدور ده مش موجود.', messageEn: 'That role does not exist.' });
    res.type('html').send(
      views.roleEditor(ctx, { detail, groups: members.catalogue(), canManage: page.can(identity, 'app.users.manage') })
    );
  } catch (err) { next(err); }
});

router.post('/roles/:key', async (req, res, next) => {
  try {
    if (!require('../core/rbac').can(req, 'app.users.manage')) {
      return errorView.send(res, 403, { titleAr: 'مش مسموح', titleEn: 'Not allowed', messageAr: 'مش من صلاحياتك تعدّل الأدوار.', messageEn: 'Editing roles is not in your role.' });
    }
    const roles = require('../services/roles');
    const raw = req.body.permissions;
    const wanted = Array.isArray(raw) ? raw : raw ? [raw] : [];
    try {
      if (req.body.name_ar) roles.rename({ tenantId: req.tenant.id, roleKey: req.params.key, nameAr: req.body.name_ar });
      roles.setPermissions({ tenantId: req.tenant.id, roleKey: req.params.key, permissions: wanted });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الدور اتحفظ.', 'The role was saved.') });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    res.redirect(303, `/app/roles/${req.params.key}`);
  } catch (err) { next(err); }
});

router.post('/roles/:key/remove', async (req, res, next) => {
  try {
    if (!require('../core/rbac').can(req, 'app.users.manage')) {
      return errorView.send(res, 403, { titleAr: 'مش مسموح', titleEn: 'Not allowed', messageAr: 'مش من صلاحياتك تمسح أدوار.', messageEn: 'Deleting roles is not in your role.' });
    }
    const roles = require('../services/roles');
    try {
      roles.remove({ tenantId: req.tenant.id, roleKey: req.params.key });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الدور اتمسح.', 'The role was deleted.') });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    res.redirect(303, '/app/roles');
  } catch (err) { next(err); }
});

router.get('/users/:id', async (req, res, next) => {
  try {
    const identity = await page.me(req);
    const ctx = await page.ctxFor(req, { identity });
    const members = require('../services/members');
    const db = require('../db');
    const detail = members.get(req.tenant.id, req.params.id);
    if (!detail) return errorView.send(res, 404, { titleAr: 'مش موجود', titleEn: 'Not found', messageAr: 'العضو ده مش في حسابك.', messageEn: 'That member is not in your account.' });
    res.type('html').send(
      views.memberPermissions(ctx, {
        detail,
        groups: members.catalogue(),
        roles: require('../services/roles').all(req.tenant.id, ctx.modules),
        canManage: page.can(identity, 'app.users.manage')
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/permissions', async (req, res, next) => {
  try {
    if (!require('../core/rbac').can(req, 'app.users.manage')) {
      return errorView.send(res, 403, { titleAr: 'مش مسموح', titleEn: 'Not allowed', messageAr: 'مش من صلاحياتك تعدّل صلاحيات حد.', messageEn: 'Changing permissions is not in your role.' });
    }
    const members = require('../services/members');
    const raw = req.body.permissions;
    const wanted = Array.isArray(raw) ? raw : raw ? [raw] : [];
    try {
      members.setPermissions({ tenantId: req.tenant.id, memberId: req.params.id, wanted, actorId: req.user && req.user.id });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الصلاحيات اتحفظت.', 'Permissions saved.') });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    res.redirect(303, `/app/users/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/role', async (req, res, next) => {
  try {
    if (!require('../core/rbac').can(req, 'app.users.manage')) {
      return errorView.send(res, 403, { titleAr: 'مش مسموح', titleEn: 'Not allowed', messageAr: 'مش من صلاحياتك تغيّر الأدوار.', messageEn: 'Changing roles is not in your role.' });
    }
    const members = require('../services/members');
    try {
      members.setRole({ tenantId: req.tenant.id, memberId: req.params.id, roleKey: req.body.role_key });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الدور اتغير.', 'Role changed.') });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    res.redirect(303, `/app/users/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/remove', async (req, res, next) => {
  try {
    if (!require('../core/rbac').can(req, 'app.users.manage')) {
      return errorView.send(res, 403, { titleAr: 'مش مسموح', titleEn: 'Not allowed', messageAr: 'مش من صلاحياتك تشيل أعضاء.', messageEn: 'Removing members is not in your role.' });
    }
    const members = require('../services/members');
    try {
      members.remove({ tenantId: req.tenant.id, memberId: req.params.id });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'العضو اتشال من الحساب.', 'The member was removed.') });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    res.redirect(303, '/app/users');
  } catch (err) {
    next(err);
  }
});

router.get('/subscription', async (req, res, next) => {
  try {
    const [sub, plansRes] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/tenant/subscription')),
      api.get(req, '/api/v1/plans')
    ]);
    if (!sub) return;
    const ctx = await page.ctxFor(req);
    res.type('html').send(
      views.subscription(ctx, {
        subscription: sub.body.subscription,
        entitlements: sub.body.entitlements,
        events: sub.body.events,
        plans: plansRes.body.plans
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/subscription/change', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/subscription/change', { plan_code: req.body.plan_code }));
    if (!result) return;
    const applied = result.status < 400 && result.body && result.body.applied === 'now';
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status >= 400
          ? (result.body.error && result.body.error.message_ar) || 'تعذر تغيير الباقة'
          : applied
            ? bi(req.locale, 'تمت الترقية. الموديولات والمزايا الجديدة اتفعّلت فورًا.', 'Upgraded. The new modules and features are active now.')
            : bi(req.locale, 'التخفيض اتسجل وهيتطبق في آخر الفترة المدفوعة. بياناتك محفوظة زي ما هي.', 'Downgrade scheduled for the end of the paid period. Your data stays as it is.')
    });
    return res.redirect(303, '/app/subscription');
  } catch (err) {
    return next(err);
  }
});

router.post('/subscription/request', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/subscription/request', req.body));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? bi(req.locale, 'وصلنا طلبك وفريق ZENO هيتواصل معاك.', 'Request received. The ZENO team will follow up.')
          : (result.body.error && result.body.error.message_ar) || 'تعذر إرسال الطلب'
    });
    res.redirect(303, '/app/subscription');
  } catch (err) {
    next(err);
  }
});

router.get('/billing', async (req, res, next) => {
  try {
    const [billingRes, plansRes] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/tenant/billing')),
      api.get(req, '/api/v1/plans')
    ]);
    if (!billingRes) return;
    const identity = await page.me(req);
    const ctx = await page.ctxFor(req, { identity });
    const billingViews = require('../views/billing');
    res.type('html').send(
      billingViews.tenantBilling(ctx, {
        invoices: billingRes.body.invoices,
        payments: billingRes.body.payments,
        planChanges: billingRes.body.plan_changes,
        subscription: billingRes.body.subscription,
        plans: plansRes.body.plans,
        canDeclare: page.can(identity, 'app.billing.declare')
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/billing/payments', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, '/api/v1/tenant/billing/payments', {
        invoice_id: req.body.invoice_id,
        method: req.body.method || 'manual_bank_transfer',
        reference: req.body.reference,
        amount: req.body.amount
      })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400
        ? bi(req.locale, 'وصلنا إعلان الدفع. هيتراجع ويتأكد من فريق ZENO.', 'Payment declared. The ZENO team will verify and confirm it.')
        : (result.body.error && result.body.error.message_ar) || 'تعذر تسجيل الدفعة'
    });
    res.redirect(303, '/app/billing');
  } catch (err) {
    next(err);
  }
});

router.post('/billing/plan-change', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/plan-changes', { to_plan: req.body.to_plan }));
    if (!result) return;
    if (result.status < 400) {
      const quote = result.body.quote;
      const kind = result.body.change.kind;
      http.setFlash(res, {
        type: 'ok',
        message:
          kind === 'downgrade'
            ? bi(req.locale, 'تم جدولة التخفيض لنهاية الفترة الحالية.', 'The downgrade is scheduled for the end of the current period.')
            : bi(
                req.locale,
                `الترقية جاهزة: المطلوب ${quote.amountDue} ج.م بعد خصم ${quote.credit} ج.م عن ${quote.remainingDays} يوم متبقية. الفاتورة صدرت.`,
                `Upgrade ready: ${quote.amountDue} EGP due after a ${quote.credit} EGP credit for ${quote.remainingDays} remaining days. The invoice was issued.`
              )
      });
    } else {
      http.setFlash(res, { type: 'error', message: (result.body.error && result.body.error.message_ar) || 'تعذر تنفيذ التغيير' });
    }
    res.redirect(303, '/app/billing');
  } catch (err) {
    next(err);
  }
});

router.get('/notifications', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant/notifications'));
    if (!result) return;
    const ctx = await page.ctxFor(req);
    res.type('html').send(views.notifications(ctx, { rows: result.body.data }));
  } catch (err) {
    next(err);
  }
});

module.exports = router;

router.get('/users', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant/users'));
    if (!result) return;
    const identity = await page.me(req);
    const ctx = await page.ctxFor(req, { identity });
    res.type('html').send(
      views.users(ctx, {
        members: result.body.data,
        roles: result.body.roles,
        canManage: page.can(identity, 'app.users.manage')
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/users', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/users', req.body));
    if (!result) return;
    if (result.status === 201) {
      http.setFlash(res, {
        type: 'ok',
        message: bi(req.locale, 'تمت إضافة المستخدم. رابط التفعيل:', 'User added. Setup link:'),
        setupUrl: result.body.setup_url
      });
    } else {
      http.setFlash(res, {
        type: 'error',
        message: (result.body.error && result.body.error.message_ar) || 'تعذر إضافة المستخدم'
      });
    }
    res.redirect(303, '/app/users');
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/status', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenant/users/${encodeURIComponent(req.params.id)}/status`, { status: req.body.status })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? t(req.locale, 'flash.saved') : (result.body.error && result.body.error.message_ar) || 'تعذر التحديث'
    });
    res.redirect(303, '/app/users');
  } catch (err) {
    next(err);
  }
});

router.get('/subscription', async (req, res, next) => {
  try {
    const [sub, plansRes] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/tenant/subscription')),
      api.get(req, '/api/v1/plans')
    ]);
    if (!sub) return;
    const ctx = await page.ctxFor(req);
    res.type('html').send(
      views.subscription(ctx, {
        subscription: sub.body.subscription,
        entitlements: sub.body.entitlements,
        events: sub.body.events,
        plans: plansRes.body.plans
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/subscription/change', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/subscription/change', { plan_code: req.body.plan_code }));
    if (!result) return;
    const applied = result.status < 400 && result.body && result.body.applied === 'now';
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status >= 400
          ? (result.body.error && result.body.error.message_ar) || 'تعذر تغيير الباقة'
          : applied
            ? bi(req.locale, 'تمت الترقية. الموديولات والمزايا الجديدة اتفعّلت فورًا.', 'Upgraded. The new modules and features are active now.')
            : bi(req.locale, 'التخفيض اتسجل وهيتطبق في آخر الفترة المدفوعة. بياناتك محفوظة زي ما هي.', 'Downgrade scheduled for the end of the paid period. Your data stays as it is.')
    });
    return res.redirect(303, '/app/subscription');
  } catch (err) {
    return next(err);
  }
});

router.post('/subscription/request', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/subscription/request', req.body));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? bi(req.locale, 'وصلنا طلبك وفريق ZENO هيتواصل معاك.', 'Request received. The ZENO team will follow up.')
          : (result.body.error && result.body.error.message_ar) || 'تعذر إرسال الطلب'
    });
    res.redirect(303, '/app/subscription');
  } catch (err) {
    next(err);
  }
});

router.get('/billing', async (req, res, next) => {
  try {
    const [billingRes, plansRes] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/tenant/billing')),
      api.get(req, '/api/v1/plans')
    ]);
    if (!billingRes) return;
    const identity = await page.me(req);
    const ctx = await page.ctxFor(req, { identity });
    const billingViews = require('../views/billing');
    res.type('html').send(
      billingViews.tenantBilling(ctx, {
        invoices: billingRes.body.invoices,
        payments: billingRes.body.payments,
        planChanges: billingRes.body.plan_changes,
        subscription: billingRes.body.subscription,
        plans: plansRes.body.plans,
        canDeclare: page.can(identity, 'app.billing.declare')
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/billing/payments', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, '/api/v1/tenant/billing/payments', {
        invoice_id: req.body.invoice_id,
        method: req.body.method || 'manual_bank_transfer',
        reference: req.body.reference,
        amount: req.body.amount
      })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400
        ? bi(req.locale, 'وصلنا إعلان الدفع. هيتراجع ويتأكد من فريق ZENO.', 'Payment declared. The ZENO team will verify and confirm it.')
        : (result.body.error && result.body.error.message_ar) || 'تعذر تسجيل الدفعة'
    });
    res.redirect(303, '/app/billing');
  } catch (err) {
    next(err);
  }
});

router.post('/billing/plan-change', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/plan-changes', { to_plan: req.body.to_plan }));
    if (!result) return;
    if (result.status < 400) {
      const quote = result.body.quote;
      const kind = result.body.change.kind;
      http.setFlash(res, {
        type: 'ok',
        message:
          kind === 'downgrade'
            ? bi(req.locale, 'تم جدولة التخفيض لنهاية الفترة الحالية.', 'The downgrade is scheduled for the end of the current period.')
            : bi(
                req.locale,
                `الترقية جاهزة: المطلوب ${quote.amountDue} ج.م بعد خصم ${quote.credit} ج.م عن ${quote.remainingDays} يوم متبقية. الفاتورة صدرت.`,
                `Upgrade ready: ${quote.amountDue} EGP due after a ${quote.credit} EGP credit for ${quote.remainingDays} remaining days. The invoice was issued.`
              )
      });
    } else {
      http.setFlash(res, { type: 'error', message: (result.body.error && result.body.error.message_ar) || 'تعذر تنفيذ التغيير' });
    }
    res.redirect(303, '/app/billing');
  } catch (err) {
    next(err);
  }
});

router.get('/notifications', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant/notifications'));
    if (!result) return;
    const ctx = await page.ctxFor(req);
    res.type('html').send(views.notifications(ctx, { rows: result.body.data, notices: result.body.notices || [] }));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
