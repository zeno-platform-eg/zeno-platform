'use strict';
/** ZENO Control pages. Every read/write is an /api/v1 call. */
const express = require('express');
const api = require('../core/internalApi');
const http = require('../core/http');
const sessions = require('../core/sessions');
const views = require('../views/control');
const companyViews = require('../views/company');
const publicViews = require('../views/public');
const errorView = require('../views/error');
const page = require('./pageContext');
const { t, bi } = require('../core/i18n');
const accessLinks = require('../services/accessLinks');
const registrationService = require('../services/registration');
const nodeFs = require('node:fs');
const nodePath = require('node:path');
const security = require('../core/security');

const router = express.Router();

// Control asks the API as Control, always: a founder who also holds a workspace
// session must never be answered as the tenant inside this panel.
router.use((req, res, next) => {
  req.pageSurface = 'control';
  next();
});

router.use(sessions.load('control'));
router.use((req, res, next) => {
  req.flash = http.readFlash(req, res);
  req.csrf = req.session ? req.session.csrfToken : '';
  next();
});

/**
 * The logo the Founder uploads while approving.
 *
 * The browser posts the file itself as the request body with its own image
 * content type, exactly like the store's media uploads, so there is no multipart
 * parser to get wrong. The CSRF token travels in the x-csrf-token header because
 * this runs before the form-body CSRF middleware, which needs a parsed form.
 * It sits after the session loader so the caller is known, and before the form
 * CSRF middleware because the body here is an image, not a form.
 */
const LOGO_ROOT = nodePath.join(require('../core/paths').uploadsRoot(), 'control');
const LOGO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
router.post('/registrations/:id/logo', express.raw({ type: Object.keys(LOGO_TYPES), limit: '7mb' }), (req, res) => {
  if (!req.user || !req.user.isPlatform) return res.status(401).json({ error: 'sign in again' });
  if (!req.session || req.headers['x-csrf-token'] !== req.session.csrfToken) {
    return res.status(403).json({ error: 'reload the page and try again' });
  }
  const ext = LOGO_TYPES[String(req.headers['content-type'] || '').split(';')[0].trim()];
  if (!ext) return res.status(400).json({ error: 'only JPEG, PNG or WebP images are accepted' });
  if (!req.body || !req.body.length) return res.status(400).json({ error: 'the file arrived empty' });
  if (req.body.length > 6 * 1024 * 1024) return res.status(400).json({ error: 'the image is larger than 6 MB' });
  nodeFs.mkdirSync(LOGO_ROOT, { recursive: true });
  const name = `${String(req.params.id).replace(/[^A-Za-z0-9_-]/g, '')}-${security.randomToken(6)}.${ext}`;
  nodeFs.writeFileSync(nodePath.join(LOGO_ROOT, name), req.body);
  return res.json({ url: `/assets/uploads/control/${name}` });
});

// ── Sign in / out ──────────────────────────────────────────────────────────
router.get('/login', async (req, res, next) => {
  try {
    // The door always asks. It used to forward a visitor straight into the
    // console when a Control cookie happened to be in the browser, so a link at
    // the bottom of a public page opened the owner console with no password.
    // The session still works for /control itself; the door does not read it.
    const brandRes = await api.get(req, '/api/v1/public/brand');
    const csrf = http.publicCsrf(req, res);
    res.type('html').send(
      publicViews.loginPage({
        locale: req.locale,
        brand: brandRes.body.brand,
        surface: 'control',
        next: String(req.query.next || ''),
        csrf
      })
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
      surface: 'control'
    });
    if (result.status !== 200) {
      if (result.status === 429) return http.tooMany(res, 60);
      const brandRes = await api.get(req, '/api/v1/public/brand');
      const csrf = http.publicCsrf(req, res);
      const err = result.body && result.body.error ? result.body.error : {};
      return res.status(401).type('html').send(
        publicViews.loginPage({
          locale: req.locale,
          brand: brandRes.body.brand,
          surface: 'control',
          next: String(req.body.next || ''),
          email: String(req.body.email || ''),
          error: req.locale === 'en' ? err.message : err.message_ar,
          csrf
        })
      );
    }
    api.forwardCookies(result, res);
    const nextUrl = String(req.body.next || '');
    return res.redirect(303, nextUrl.startsWith('/control') ? nextUrl : '/control');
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
    sessions.clearSessionCookie(res, 'control');
    res.redirect(303, '/control/login');
  } catch (err) {
    next(err);
  }
});

// ── Guards ─────────────────────────────────────────────────────────────────
router.use(page.pageCsrf);

router.use((req, res, next) => {
  if (!req.user || !req.user.isPlatform) {
    return res.redirect(`/control/login?next=${encodeURIComponent(req.originalUrl || '/control')}`);
  }
  return next();
});

/** Denied API calls render the 403 page instead of raw JSON. */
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

// ── Dashboard ──────────────────────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/control/dashboard'));
    if (!result) return;
    if (result.status !== 200) return errorView.send(res, result.status, { titleAr: 'خطأ', titleEn: 'Error', messageAr: 'تعذر تحميل اللوحة', messageEn: 'Could not load the dashboard' });
    const ctx = await page.ctxFor(req);
    ctx.counts = { pending: result.body.registrationsPending };
    // Subscriptions that need his hand today: ending within a week, or already
    // closed. Each one carries a WhatsApp button with the message ready to send.
    const db = require('../db');
    const soon = db.all(
      `SELECT t.id, t.name, u.phone AS owner_phone, u.full_name AS owner_name,
              s.status, s.trial_ends_at, s.current_period_end
         FROM subscriptions s
         JOIN tenants t ON t.id = s.tenant_id
         LEFT JOIN users u ON u.id = t.owner_user_id
        WHERE s.created_at = (SELECT max(s2.created_at) FROM subscriptions s2 WHERE s2.tenant_id = t.id)
          AND (s.status IN ('expired','suspended','awaiting_payment')
               OR coalesce(s.trial_ends_at, s.current_period_end) <= ?)
        ORDER BY coalesce(s.trial_ends_at, s.current_period_end) ASC LIMIT 20`,
      [new Date(Date.now() + 7 * 86400000).toISOString()]
    );
    res.type('html').send(
      views.dashboard(
        ctx,
        Object.assign({}, result.body, {
          renewals: soon,
          attention: require('../services/attention').attention(),
          tab: String(req.query.tab || 'expiring')
        })
      )
    );
  } catch (err) {
    next(err);
  }
});

// ── The systems, and who is on each ─────────────────────────────────────────
router.get('/support', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const support = require('../services/support');
    const status = req.query.status === 'answered' ? 'answered' : 'open';
    res.type('html').send(views.supportList(ctx, { tickets: support.listAll({ status }), status }));
  } catch (err) { next(err); }
});

router.get('/support/:id', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const support = require('../services/support');
    const db = require('../db');
    const ticket = db.get('SELECT * FROM support_tickets WHERE id = ?', [req.params.id]);
    if (!ticket) return errorView.send(res, 404, { titleAr: 'مش موجودة', titleEn: 'Not found', messageAr: 'التذكرة دي مش موجودة.', messageEn: 'That ticket does not exist.' });
    const thread = support.threadFor(ticket.tenant_id, ticket.id);
    res.type('html').send(views.supportThread(ctx, { thread, tenant: db.get('SELECT * FROM tenants WHERE id = ?', [ticket.tenant_id]) }));
  } catch (err) { next(err); }
});

router.post('/support/:id', async (req, res, next) => {
  try {
    const support = require('../services/support');
    const db = require('../db');
    const ticket = db.get('SELECT * FROM support_tickets WHERE id = ?', [req.params.id]);
    if (!ticket) return errorView.send(res, 404, { titleAr: 'مش موجودة', titleEn: 'Not found', messageAr: 'التذكرة دي مش موجودة.', messageEn: 'That ticket does not exist.' });
    try {
      support.reply({ tenantId: ticket.tenant_id, ticketId: ticket.id, author: 'owner', authorName: 'Support team', body: req.body.body });
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'الرد اتبعت للتاجر.', 'The reply reached the merchant.') });
    } catch (err) {
      http.setFlash(res, { type: 'error', message: err.message });
    }
    res.redirect(303, `/control/support/${ticket.id}`);
  } catch (err) { next(err); }
});

router.get('/systems', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const controlMoney = require('../services/controlMoney');
    const modulesService = require('../services/modules');
    const counts = controlMoney.systemCounts();
    const db = require('../db');
    const perTenant = db.all('SELECT module, COUNT(DISTINCT tenant_id) AS n FROM tenant_modules GROUP BY module');
    const tenants = {};
    for (const row of perTenant) tenants[row.module] = Number(row.n);
    const systems = (modulesService.MODULES || []).map((key) => ({ key, active: (counts[key] || {}).active || 0, suspended: (counts[key] || {}).suspended || 0, tenants: tenants[key] || 0 }));
    res.type('html').send(views.systemsPage(ctx, { systems }));
  } catch (err) {
    next(err);
  }
});

// ── CSV exports: merchants and invoices ─────────────────────────────────────
function csvCell(value) {
  return `"${String(value === null || value === undefined ? '' : value).replace(/"/g, '""')}"`;
}

function sendCsv(res, filename, head, rows) {
  const csv = [head.join(',')].concat(rows.map((row) => row.map(csvCell).join(','))).join('\r\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="${filename}"`);
  res.send('\uFEFF' + csv);
}

router.get('/tenants.csv', async (req, res, next) => {
  try {
    const db = require('../db');
    const rows = db.all(`SELECT t.name, t.slug, t.status, t.created_at,
        (SELECT pl.name_ar FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id WHERE s.tenant_id = t.id ORDER BY s.created_at DESC LIMIT 1) AS plan_name,
        (SELECT u.email FROM users u WHERE u.id = t.owner_user_id) AS owner_email
      FROM tenants t ORDER BY t.created_at DESC`);
    sendCsv(res, 'zeno-merchants.csv', ['merchant', 'slug', 'status', 'plan', 'owner_email', 'created_at'],
      rows.map((r) => [r.name, r.slug, r.status, r.plan_name || '', r.owner_email || '', r.created_at]));
  } catch (err) {
    next(err);
  }
});

router.get('/billing.csv', async (req, res, next) => {
  try {
    const db = require('../db');
    const rows = db.all(`SELECT i.number, t.name AS tenant_name, i.total, i.currency, i.status, i.issued_at, i.due_at
      FROM platform_invoices i JOIN tenants t ON t.id = i.tenant_id ORDER BY i.issued_at DESC`);
    sendCsv(res, 'zeno-invoices.csv', ['invoice', 'merchant', 'total', 'currency', 'status', 'issued_at', 'due_at'],
      rows.map((r) => [r.number, r.tenant_name, r.total, r.currency, r.status, r.issued_at, r.due_at]));
  } catch (err) {
    next(err);
  }
});

// ── Money: what came in, what is overdue, who is due when ──────────────────
router.get('/money', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/control/money'));
    if (!result) return;
    if (result.status !== 200) return errorView.send(res, result.status, { titleAr: 'خطأ', titleEn: 'Error', messageAr: 'تعذر تحميل الفلوس', messageEn: 'Could not load the money view' });
    const ctx = await page.ctxFor(req);
    res.type('html').send(views.moneyPage(ctx, result.body));
  } catch (err) {
    next(err);
  }
});

router.get('/money.csv', async (req, res, next) => {
  try {
    const controlMoney = require('../services/controlMoney');
    const rows = controlMoney.dueList();
    const head = ['merchant', 'plan', 'invoice', 'due_at', 'total', 'paid', 'balance', 'currency'];
    const cell = (value) => `"${String(value === null || value === undefined ? '' : value).replace(/"/g, '""')}"`;
    const csv = [head.join(',')].concat(rows.map((row) => [row.tenant_name, row.plan_name_ar || row.plan_name_en || '', row.number, row.due_at, row.total, row.paid, row.balance, row.currency].map(cell).join(','))).join('\r\n');
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', 'attachment; filename="zeno-dues.csv"');
    res.send('\uFEFF' + csv);
  } catch (err) {
    next(err);
  }
});

// ── Registrations ──────────────────────────────────────────────────────────
router.get('/clients/:id', async (req, res, next) => {
  try {
    const clientsService = require('../services/clients');
    const found = clientsService.get(req.params.id);
    if (!found) {
      return errorView.send(res, 404, {
        titleAr: 'العميل مش موجود',
        titleEn: 'Client not found',
        messageAr: 'العميل ده مش موجود.',
        messageEn: 'That client does not exist.'
      });
    }
    const ctx = await page.ctxFor(req);
    return res.type('html').send(views.clientDetail(ctx, { client: found.row, activity: found.activity }));
  } catch (err) {
    next(err);
  }
});

router.get('/clients', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const clientsService = require('../services/clients');
    ctx.counts = { ...(ctx.counts || {}), clients: clientsService.count() };
    return res.type('html').send(views.clientsPage(ctx, { rows: clientsService.list() }));
  } catch (err) {
    return next(err);
  }
});

router.get('/registrations', async (req, res, next) => {
  try {
    const status = String(req.query.status || 'all');
    const q = String(req.query.q || '');
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    const system = String(req.query.system || '');
    const pageNum = Math.max(1, Number(req.query.page || 1));
    const [result, savedRes] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/registrations', { query: { status, q, from, to, system, page: pageNum, per_page: 20 } })),
      api.get(req, '/api/v1/filters', { query: { resource: 'registrations' } })
    ]);
    if (!result) return;
    if (result.status !== 200) return errorView.send(res, result.status, { titleAr: 'خطأ', titleEn: 'Error', messageAr: 'تعذر تحميل الطلبات', messageEn: 'Could not load requests' });
    const ctx = await page.ctxFor(req);
    ctx.counts = { pending: result.body.meta.counts.pending };
    res.type('html').send(
      views.registrations(ctx, {
        rows: result.body.data,
        total: result.body.meta.total,
        page: result.body.meta.page,
        pages: result.body.meta.pages,
        status,
        q,
        counts: result.body.meta.counts,
        filters: { from, to, system },
        saved: savedRes.status === 200 ? savedRes.body.data : []
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/registrations/:id', async (req, res, next) => {
  try {
    const [detail, plansRes] = await Promise.all([
      callPage(req, res, () => api.get(req, `/api/v1/registrations/${encodeURIComponent(req.params.id)}`)),
      api.get(req, '/api/v1/plans')
    ]);
    if (!detail) return;
    if (detail.status !== 200) {
      return errorView.send(res, detail.status, {
        titleAr: 'الطلب مش موجود',
        titleEn: 'Request not found',
        messageAr: 'الطلب ده مش موجود.',
        messageEn: 'That request does not exist.'
      });
    }
    const ctx = await page.ctxFor(req);
    // The address this approval will hand over, for every system it could be,
    // built from the store name as it stands. The Founder sees the exact link
    // before he approves, and the stored one after.
    const prospectiveSlug = registrationService.uniqueSlug(detail.body.request.company_name);
    res.type('html').send(
      views.registrationDetail(ctx, {
        database: require('../services/tenantDb').registrationDatabase(req.params.id),
        request: detail.body.request,
        plans: plansRes.body.plans,
        accessOptions: accessLinks.optionsForSlug(prospectiveSlug),
        prospectiveSlug,
        takenSlugs: require('../db').all('SELECT slug FROM tenants').map((row) => row.slug),
        reservedSlugs: Array.from(require('../services/registration').RESERVED_SLUGS),
        defaults: {
          planCode: detail.body.defaults.plan_code,
          trialMode: detail.body.defaults.trial_mode,
          trialDefaultDays: detail.body.defaults.trial_default_days,
          // The system the customer asked for decides the default, and with it
          // the address the approval hands over.
          system: accessLinks.family(detail.body.request.requested_system) || 'business'
        }
      })
    );
  } catch (err) {
    next(err);
  }
});

function reviewAction(path, successKey) {
  return async (req, res, next) => {
    try {
      const result = await callPage(req, res, () =>
        api.post(req, `/api/v1/registrations/${encodeURIComponent(req.params.id)}${path}`, req.body)
      );
      if (!result) return;
      if (result.status >= 400) {
        http.setFlash(res, {
          type: 'error',
          message: (result.body && result.body.error && result.body.error.message_ar) || 'تعذر تنفيذ الإجراء'
        });
        return res.redirect(303, `/control/registrations/${req.params.id}`);
      }
      if (path === '/approve') {
        http.setFlash(res, {
          type: 'ok',
          message: t(req.locale, successKey),
          setupUrl: result.body.setupUrl,
          accessUrl: result.body.accessUrl,
          accessLabelAr: result.body.accessLabelAr,
          accessLabelEn: result.body.accessLabelEn,
          ownerEmail: result.body.ownerEmail,
          password: result.body.password || null
        });
        return res.redirect(303, `/control/tenants/${result.body.tenantId}`);
      }
      http.setFlash(res, { type: 'ok', message: t(req.locale, successKey) });
      return res.redirect(303, `/control/registrations/${req.params.id}`);
    } catch (err) {
      return next(err);
    }
  };
}

router.post('/registrations/:id/approve', reviewAction('/approve', 'flash.approved'));
router.post('/registrations/:id/reject', reviewAction('/reject', 'flash.rejected'));
router.post('/registrations/:id/request-info', reviewAction('/request-info', 'flash.info_requested'));

// ── Tenants ────────────────────────────────────────────────────────────────
router.get('/tenants', async (req, res, next) => {
  try {
    const status = String(req.query.status || 'all');
    const q = String(req.query.q || '');
    const plan = String(req.query.plan || '');
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    const pageNum = Math.max(1, Number(req.query.page || 1));
    const [result, savedRes, plansRes] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/tenants', { query: { status, q, plan, from, to, page: pageNum, per_page: 20 } })),
      api.get(req, '/api/v1/filters', { query: { resource: 'tenants' } }),
      api.get(req, '/api/v1/plans')
    ]);
    if (!result) return;
    if (result.status !== 200) return errorView.send(res, result.status, { titleAr: 'خطأ', titleEn: 'Error', messageAr: 'تعذر تحميل العملاء', messageEn: 'Could not load tenants' });
    const ctx = await page.ctxFor(req);
    res.type('html').send(
      views.tenants(ctx, {
        rows: result.body.data,
        total: result.body.meta.total,
        page: result.body.meta.page,
        pages: result.body.meta.pages,
        status,
        q,
        filters: { plan, from, to },
        saved: savedRes.status === 200 ? savedRes.body.data : [],
        plans: plansRes.status === 200 ? plansRes.body.plans : []
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/tenants/new', async (req, res, next) => {
  try {
    const plansRes = await api.get(req, '/api/v1/plans');
    const ctx = await page.ctxFor(req);
    res.type('html').send(views.tenantNew(ctx, { plans: plansRes.body.plans }));
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/new', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenants', req.body));
    if (!result) return;
    if (result.status === 201) {
      http.setFlash(res, { type: 'ok', message: t(req.locale, 'flash.saved'), setupUrl: result.body.setupUrl });
      return res.redirect(303, `/control/tenants/${result.body.tenantId}`);
    }
    const plansRes = await api.get(req, '/api/v1/plans');
    const ctx = await page.ctxFor(req);
    return res.status(422).type('html').send(
      views.tenantNew(ctx, {
        plans: plansRes.body.plans,
        errors: (result.body && result.body.error && result.body.error.fields) || {},
        values: req.body
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/tenants/:id/impersonate', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/impersonate`, {}));
    if (!result) return;
    if (result.status >= 400) {
      http.setFlash(res, {
        type: 'error',
        message: (result.body && result.body.error && result.body.error.message_ar) || 'تعذر الدخول كحساب العميل'
      });
      return res.redirect(303, `/control/tenants/${req.params.id}`);
    }
    // The API issued the tenant session; the browser keeps both cookies, so he
    // can come back to Control without signing in again.
    api.forwardCookies(result, res);
    return res.redirect(303, '/app');
  } catch (err) {
    return next(err);
  }
});

router.post('/tenants/:id/payment-lock', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/payment-lock`, { until: req.body.until })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? req.body.until
            ? 'تم قفل مساحة العمل لحد التاريخ المحدد.'
            : 'تم رفع القفل.'
          : (result.body && result.body.error && result.body.error.message_ar) || 'تعذر تنفيذ الإجراء'
    });
    return res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    return next(err);
  }
});

router.post('/tenants/:id/notices', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/notices`, { body: req.body.body })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? 'تم إرسال الإشعار للعميل.'
          : (result.body && result.body.error && result.body.error.message_ar) || 'تعذر إرسال الإشعار'
    });
    return res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    return next(err);
  }
});

router.get('/tenants/:id', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}`));
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, result.status, {
        titleAr: 'الحساب مش موجود',
        titleEn: 'Tenant not found',
        messageAr: 'الحساب ده مش موجود.',
        messageEn: 'That tenant does not exist.'
      });
    }
    const ctx = await page.ctxFor(req);
    const flash = req.flash || {};
    const dbState = await api.get(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/database`);
    const noticesRes = await api.get(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/notices`);
    const purgeRes = await api.get(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/purge`);
    res.type('html').send(
      views.tenantDetail(ctx, {
        detail: result.body,
        setupLink: flash.setupUrl || null,
        access: flash.accessUrl
          ? {
              url: flash.accessUrl,
              labelAr: flash.accessLabelAr,
              labelEn: flash.accessLabelEn,
              ownerEmail: flash.ownerEmail,
              password: flash.password || null
            }
          : null,
        notices: noticesRes.status === 200 ? noticesRes.body.data : [],
        purge: purgeRes.status === 200 ? purgeRes.body : null,
        database: dbState.status === 200 ? dbState.body : null,
        modules: require('../services/modules').listFor(req.params.id),
        planChoices: planChoicesFor(req.params.id) })
    );
  } catch (err) {
    next(err);
  }
});

/**
 * The other plans this tenant could move to, and what moving to each one does.
 *
 * An upgrade lands now and the price changes with it; a downgrade waits for the
 * end of the period, so nothing he paid for disappears the moment he presses.
 * The screen says which of the two it is before he presses anything.
 */
function planChoicesFor(tenantId) {
  const subscriptions = require('../services/subscriptions');
  const sub = subscriptions.currentForTenant(tenantId);
  if (!sub) return { current: null, choices: [] };
  const plans = require('../services/plans');
  const current = plans.getById ? plans.getById(sub.plan_id) : null;
  const family = require('../services/accessLinks').family(current && current.system);
  const sameFamily = plans.list().filter((plan) => require('../services/accessLinks').family(plan.system) === family);
  const currentModules = subscriptions.modulesForPlan(current);
  const effectiveAt = sub.current_period_end || sub.trial_ends_at || null;
  const choices = sameFamily
    .filter((plan) => plan.id !== sub.plan_id)
    .map((plan) => {
      const nextModules = subscriptions.modulesForPlan(plan);
      const isUpgrade = nextModules.some((m) => !currentModules.includes(m)) || Number(plan.price_monthly) >= Number(current.price_monthly);
      return {
        code: plan.code,
        nameAr: plan.name_ar,
        nameEn: plan.name_en,
        price: Number(plan.price_monthly),
        currency: plan.currency,
        isUpgrade,
        effectiveAt: isUpgrade ? null : effectiveAt
      };
    });
  return { current: current ? { code: current.code, nameAr: current.name_ar, nameEn: current.name_en } : null, choices };
}

router.post('/tenants/:id/plan', async (req, res, next) => {
  try {
    if (!require('../core/rbac').can(req, 'control.tenants.manage')) {
      return res.status(403).type('text').send(bi(req.locale, 'مش مسموح', 'Not allowed'));
    }
    const subscriptions = require('../services/subscriptions');
    let flash;
    try {
      const out = subscriptions.changePlan({
        tenantId: req.params.id,
        planCode: String((req.body && req.body.plan_code) || ''),
        actorId: req.user && req.user.id
      });
      flash = {
        type: 'ok',
        message:
          out.applied === 'now'
            ? bi(req.locale, `الباقة اتغيرت دلوقتي: ${out.plan}.`, `The plan changed now: ${out.plan}.`)
            : bi(
                req.locale,
                `الباقة هتتغير آخر الفترة الحالية (${String(out.effectiveAt || '').slice(0, 10)}).`,
                `The plan changes at the end of the current period (${String(out.effectiveAt || '').slice(0, 10)}).`
              )
      };
    } catch (err) {
      flash = { type: 'error', message: err.message };
    }
    http.setFlash(res, flash);
    return res.redirect(303, `/control/tenants/${req.params.id}#plan`);
  } catch (err) {
    next(err);
  }
});

// The permanent action. It asks for the tenant's own address to be typed, and
// the service refuses while anything live is attached.
router.post('/tenants/:id/purge', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/purge`, { confirm_slug: req.body.confirm_slug })
    );
    if (!result) return;
    if (result.status < 400) {
      http.setFlash(res, {
        type: 'ok',
        message: bi(req.locale, 'الحساب اتمسح نهائيًا. سجل التدقيق فضل زي ما هو.', 'The tenant was removed for good. The audit trail stays.')
      });
      return res.redirect(303, '/control/tenants');
    }
    http.setFlash(res, {
      type: 'error',
      message: (result.body.error && result.body.error.message_ar) || 'مش هينفع يتمسح'
    });
    return res.redirect(303, `/control/tenants/${encodeURIComponent(req.params.id)}`);
  } catch (err) {
    return next(err);
  }
});

router.post('/tenants/:id/extend', async (req, res, next) => {
  try {
    const subscriptions = require('../services/subscriptions');
    const days = Number((req.body && req.body.days) || 0);
    const note = String((req.body && req.body.note) || '').trim() || null;
    let flash;
    try {
      const out = subscriptions.extendDays({ tenantId: req.params.id, days, actorId: req.user ? req.user.id : null, note });
      flash = {
        type: 'ok',
        message: bi(req.locale,
          `اتمدد ${days} يوم. الحساب فاتح لحد ${out.newEnd.slice(0, 10)}.`,
          `Extended by ${days} days. The account is open until ${out.newEnd.slice(0, 10)}.`)
      };
    } catch (err) {
      flash = { type: 'error', message: bi(req.locale, `مش قدرت أمدد: ${err.message}`, `Could not extend: ${err.message}`) };
    }
    http.setFlash(res, flash);
    res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/subscription', async (req, res, next) => {
  try {
    if (!require('../core/rbac').can(req, 'control.tenants.manage')) {
      return res.status(403).type('text').send(bi(req.locale, 'مش مسموح', 'Not allowed'));
    }
    const subscriptions = require('../services/subscriptions');
    const months = String((req.body && req.body.months) || '').trim();
    const amount = String((req.body && req.body.amount) || '').trim();
    const note = String((req.body && req.body.note) || '').trim() || null;
    let flash;
    try {
      const out = subscriptions.setTerm({
        tenantId: req.params.id,
        months: months === '' ? null : months,
        amount: amount === '' ? null : amount,
        note,
        actorId: req.user ? req.user.id : null
      });
      const end = out.subscription && out.subscription.current_period_end;
      flash = {
        type: 'ok',
        message: bi(
          req.locale,
          `اتحفظ. المدة لحد ${end ? end.slice(0, 10) : '—'}${out.invoice ? `، والفاتورة ${out.invoice} متسجلة مدفوعة` : ''}.`,
          `Saved. The term runs to ${end ? end.slice(0, 10) : '—'}${out.invoice ? `, and invoice ${out.invoice} is recorded as paid` : ''}.`
        )
      };
    } catch (err) {
      flash = { type: 'error', message: bi(req.locale, `مش اتحفظ: ${err.message}`, `Not saved: ${err.message}`) };
    }
    http.setFlash(res, flash);
    res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/modules/:module', async (req, res, next) => {
  try {
    const modulesService = require('../services/modules');
    const status = req.body.status === 'suspended' ? 'suspended' : 'active';
    modulesService.setModule(req.params.id, req.params.module, status);
    http.setFlash(res, {
      type: 'ok',
      message: status === 'suspended'
        ? t(req.locale, 'flash.module_suspended')
        : t(req.locale, 'flash.module_activated')
    });
    res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/status', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/status`, { status: req.body.status, note: req.body.note })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? t(req.locale, 'flash.status_changed') : (result.body.error && result.body.error.message_ar) || 'تعذر التحديث'
    });
    res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/extend-trial', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/extend-trial`, { days: req.body.days })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? t(req.locale, 'flash.trial_extended') : (result.body.error && result.body.error.message_ar) || 'تعذر التمديد'
    });
    res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/owner-password', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/owner-password`, { password: req.body.password })
    );
    if (!result) return;
    if (result.status >= 400) {
      http.setFlash(res, {
        type: 'error',
        message: (result.body.error && result.body.error.message_ar) || 'تعذر تعيين كلمة المرور'
      });
      return res.redirect(303, `/control/tenants/${req.params.id}`);
    }
    // Shown once, here, so he can hand it over. It is never written to a log,
    // a list or the audit row.
    http.setFlash(res, {
      type: 'ok',
      message: `${bi(req.locale, 'كلمة مرور المالك', "The owner's password")}: ${result.body.password}`,
      oneTime: true
    });
    return res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/database', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/database`, {
        provider: req.body.provider,
        project_url: req.body.project_url,
        service_key: req.body.service_key,
        connection_string: req.body.connection_string || null
      })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? bi(req.locale, 'تم حفظ المشروع. لسه ما اتحوّلش أي بيانات — اضغط تحقق من الاتصال.', 'Project saved. Nothing has moved yet — verify the connection.')
          : (result.body.error && result.body.error.message_ar) || 'تعذر حفظ المشروع'
    });
    res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/database/provision', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/database/provision`, {})
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? `${bi(req.locale, 'اتعملت الجداول جوه المشروع', 'Schema created in the project')} · ${bi(req.locale, 'إصدار', 'version')} ${(result.body && result.body.schema_version) || 0}`
          : `${bi(req.locale, 'إنشاء الجداول فشل', 'Schema creation failed')}: ${(result.body.error && result.body.error.message_ar) || ''}`
    });
    res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/database/verify', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/database/verify`, {})
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? bi(req.locale, 'المشروع رد فعلًا. الحالة: متحقق.', 'The project answered. State: verified.')
          : `${bi(req.locale, 'التحقق فشل', 'Verification failed')}: ${(result.body.error && result.body.error.message_ar) || ''}`
    });
    res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

/**
 * The one button: save what he pasted, then attach in the same press.
 *
 * The result is a flash that names every step: the project answering, the
 * schema, the rows copied and counted, and whether the tenant is on his own
 * project now. A refusal names the step that failed and leaves the tenant where
 * he was.
 */
router.post('/tenants/:id/database/attach', async (req, res, next) => {
  try {
    const projectUrl = String(req.body.project_url || '').trim();
    const serviceKey = String(req.body.service_key || '').trim();
    const connectionString = String(req.body.connection_string || '').trim();
    if (projectUrl || serviceKey || connectionString) {
      const saved = await callPage(req, res, () =>
        api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/database`, {
          provider: req.body.provider || 'supabase',
          project_url: projectUrl,
          service_key: serviceKey,
          connection_string: connectionString || null
        })
      );
      if (!saved) return;
      if (saved.status >= 400) {
        http.setFlash(res, {
          type: 'error',
          message: (saved.body.error && saved.body.error.message_ar) || bi(req.locale, 'تعذر حفظ المشروع', 'The project could not be saved')
        });
        return res.redirect(303, `/control/tenants/${req.params.id}#database`);
      }
    }
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/database/attach`, {})
    );
    if (!result) return;
    const body = result.body || {};
    if (result.status >= 400) {
      http.setFlash(res, {
        type: 'error',
        message: (result.body.error && result.body.error.message_ar) || bi(req.locale, 'العملية فشلت', 'The action failed')
      });
      return res.redirect(303, `/control/tenants/${req.params.id}#database`);
    }
    if (body.ok && body.attached) {
      const report = body.report || {};
      http.setFlash(res, {
        type: 'ok',
        message: bi(
          req.locale,
          `تم الربط والنقل: ${report.copied || 0} صف في ${report.tables ? report.tables.length : 0} جدول، والعدد اتطابق. العميل بقى على مشروعه.`,
          `Attached and moved: ${report.copied || 0} rows across ${report.tables ? report.tables.length : 0} tables, counts matched. The tenant is on his own project now.`
        )
      });
    } else {
      http.setFlash(res, {
        type: 'error',
        message: bi(
          req.locale,
          `وقفنا عند: ${body.failed === 'verify' ? 'التحقق من المشروع' : body.failed === 'schema' ? 'إنشاء الجداول' : 'نقل البيانات'} — ${body.reason || ''}. العميل لسه على قاعدة المنصة.`,
          `Stopped at: ${body.failed === 'verify' ? 'verifying the project' : body.failed === 'schema' ? 'creating the schema' : 'copying the rows'} — ${body.reason || ''}. The tenant is still on the platform database.`
        )
      });
    }
    res.redirect(303, `/control/tenants/${req.params.id}#database`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/database/test', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/database/test`, {})
    );
    if (!result) return;
    const body = result.body || {};
    http.setFlash(res, {
      type: result.status >= 400 ? 'error' : body.ok ? 'ok' : 'error',
      message:
        result.status >= 400
          ? (result.body.error && result.body.error.message_ar) || bi(req.locale, 'تعذر الاختبار', 'The test failed')
          : (body.steps || []).map((step) => `${step.ok ? '✓' : '✕'} ${step.detail}`).join(' · ')
    });
    res.redirect(303, `/control/tenants/${req.params.id}#database`);
  } catch (err) {
    next(err);
  }
});

// ── The one-click connect: Supabase's OAuth, then the same attach ──────────
//
// «ربط Supabase» sends him to Supabase. Supabase sends him back to the callback
// below with a code and the state we made for this attempt. The state row is
// what says which tenant the attempt belongs to, so the callback carries no
// tenant id and cannot be pointed at one.
router.post('/registrations/:id/database/oauth/start', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/registrations/${encodeURIComponent(req.params.id)}/database/oauth/start`, {})
    );
    if (!result) return;
    const back = `/control/registrations/${req.params.id}#database`;
    if (result.status >= 400 || !result.body || !result.body.url) {
      http.setFlash(res, {
        type: 'error',
        message: (result.body && result.body.error && result.body.error.message_ar) || bi(req.locale, 'الربط مش جاهز', 'The connect is not ready')
      });
      return res.redirect(303, back);
    }
    const ctx = await page.ctxFor(req);
    const request = require('../db').get('SELECT company_name FROM registration_requests WHERE id = ?', [req.params.id]);
    return res
      .status(200)
      .type('html')
      .send(views.oauthGoPage(ctx, { url: result.body.url, tenantName: (request && request.company_name) || '', back }));
  } catch (err) {
    next(err);
  }
});

router.post('/registrations/:id/database/project', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/registrations/${encodeURIComponent(req.params.id)}/database/project`, { ref: req.body.ref })
    );
    if (!result) return;
    const back = `/control/registrations/${req.params.id}#database`;
    if (result.status >= 400 || !result.body || result.body.ok !== true) {
      http.setFlash(res, {
        type: 'error',
        message: (result.body && result.body.error && result.body.error.message_ar) || bi(req.locale, 'المشروع ماتحفظش', 'The project was not saved')
      });
      return res.redirect(303, back);
    }
    http.setFlash(res, {
      type: 'ok',
      message: bi(req.locale, 'المشروع اتحدد للعميل ده. الموافقة دلوقتي متاحة.', 'The project is set for this client. Approval is now open.')
    });
    res.redirect(303, back);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/database/oauth/start', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/database/oauth/start`, {})
    );
    if (!result) return;
    if (result.status >= 400 || !result.body || !result.body.url) {
      http.setFlash(res, {
        type: 'error',
        message: (result.body && result.body.error && result.body.error.message_ar) || bi(req.locale, 'الربط مش جاهز', 'The connect is not ready')
      });
      return res.redirect(303, `/control/tenants/${req.params.id}#database`);
    }
    // Not a bare 302 any more: a swallowed cross-site hop left him on the same
    // screen with nothing to press. The state is already stored, so the step is
    // shown as a page that opens Supabase by itself and carries the same URL as
    // a button and a copyable line. Nothing has changed on the tenant.
    const ctx = await page.ctxFor(req);
    const tenantRow = require('../db').get('SELECT name FROM tenants WHERE id = ?', [req.params.id]);
    return res
      .status(200)
      .type('html')
      .send(views.oauthGoPage(ctx, { url: result.body.url, tenantId: req.params.id, tenantName: (tenantRow && tenantRow.name) || '' }));
  } catch (err) {
    next(err);
  }
});

router.get('/supabase/callback', async (req, res, next) => {
  try {
    // Only what arrived is sent: an `error` key present but empty would be
    // read as Supabase having refused, and the endpoint's own shape says these
    // are strings.
    const payload = { state: String(req.query.state || ''), code: String(req.query.code || '') };
    if (req.query.error) payload.error = String(req.query.error);
    const result = await callPage(req, res, () => api.post(req, '/api/v1/database/oauth/finish', payload));
    if (!result) return;
    const body = result.body || {};
    const tenantId = body.tenant_id || null;
    const registrationId = body.registration_id || null;
    const where = registrationId
      ? `/control/registrations/${registrationId}#database`
      : tenantId
        ? `/control/tenants/${tenantId}#database`
        : '/control/tenants';

    if (result.status >= 400) {
      http.setFlash(res, {
        type: 'error',
        message: (result.body.error && result.body.error.message_ar) || bi(req.locale, 'الربط فشل', 'The connect failed')
      });
      return res.redirect(303, where);
    }
    if (body.ok === false) {
      http.setFlash(res, { type: 'error', message: body.reason || bi(req.locale, 'الربط فشل', 'The connect failed') });
      return res.redirect(303, where);
    }
    if (body.needs_choice) {
      http.setFlash(res, {
        type: 'ok',
        message: bi(
          req.locale,
          `التطبيق شايف ${body.projects ? body.projects.length : 0} مشروع. اختار المشروع اللي عملته للعميل ده.`,
          `The app can reach ${body.projects ? body.projects.length : 0} projects. Pick the one you made for this client.`
        )
      });
      return res.redirect(303, where);
    }
    if (registrationId) {
      http.setFlash(res, {
        type: 'ok',
        message: bi(
          req.locale,
          `المشروع اتحدد للعميل ده: ${body.project_name || body.project_ref || ''}. الموافقة دلوقتي متاحة.`,
          `The project is set for this client: ${body.project_name || body.project_ref || ''}. Approval is now open.`
        )
      });
      return res.redirect(303, where);
    }
    http.setFlash(res, {
      type: 'ok',
      message: bi(
        req.locale,
        `اتربط المشروع واتنقلت بيانات العميل: ${(body.report && body.report.copied) || 0} صف.`, 
        `The project is connected and his rows moved: ${(body.report && body.report.copied) || 0} rows.`
      )
    });
    res.redirect(303, where);
  } catch (err) {
    next(err);
  }
});

/**
 * «افصل القاعدة»: give the tenant back to the platform database.
 *
 * A refusal is an answer, not an error: when the project holds rows the platform
 * does not, the flash names the tables and offers the copy-back press.
 */
router.post('/tenants/:id/database/detach', async (req, res, next) => {
  try {
    const copyBack = String(req.body.copy_back || '') === 'true';
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/database/detach`, { copy_back: copyBack })
    );
    if (!result) return;
    const body = result.body || {};
    if (result.status >= 400) {
      http.setFlash(res, {
        type: 'error',
        message: (result.body.error && result.body.error.message_ar) || bi(req.locale, 'الفصل فشل', 'The detach failed')
      });
    } else if (body.ok && body.detached) {
      const moved = (body.copied || []).reduce((n, row) => n + (row.landed || 0), 0);
      http.setFlash(res, {
        type: 'ok',
        message: bi(
          req.locale,
          moved
            ? `اتفصل العميل ورجع لقاعدة المنصة، واتنقل ${moved} صف من مشروعه قبل الفصل.`
            : 'اتفصل العميل ورجع لقاعدة المنصة. مفيش صفوف كانت محتاجة رجوع.',
          moved
            ? `Detached, and ${moved} rows were brought back to the platform database before the link was cleared.`
            : 'Detached. He is on the platform database again, and nothing needed bringing back.'
        )
      });
    } else {
      http.setFlash(res, { type: 'error', message: body.reason || bi(req.locale, 'الفصل فشل', 'The detach failed') });
    }
    res.redirect(303, `/control/tenants/${req.params.id}#database`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/database/oauth/project', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/database/oauth/project`, {
        ref: String(req.body.ref || '')
      })
    );
    if (!result) return;
    const body = result.body || {};
    if (result.status >= 400) {
      http.setFlash(res, {
        type: 'error',
        message: (result.body.error && result.body.error.message_ar) || bi(req.locale, 'الربط فشل', 'The connect failed')
      });
    } else if (body.ok && body.attached) {
      http.setFlash(res, {
        type: 'ok',
        message: bi(
          req.locale,
          `اتربط المشروع واتنقلت بيانات العميل: ${(body.report && body.report.copied) || 0} صف في ${(body.report && body.report.tables ? body.report.tables.length : 0)} جدول.`,
          `The project is connected and his rows moved: ${(body.report && body.report.copied) || 0} rows across ${(body.report && body.report.tables ? body.report.tables.length : 0)} tables.`
        )
      });
    } else {
      http.setFlash(res, {
        type: 'error',
        message: bi(
          req.locale,
          `وقفنا عند: ${body.failed === 'verify' ? 'التحقق من المشروع' : body.failed === 'schema' ? 'إنشاء الجداول' : 'نقل البيانات'} — ${body.reason || ''}. العميل لسه على قاعدة المنصة.`,
          `Stopped at: ${body.failed === 'verify' ? 'verifying the project' : body.failed === 'schema' ? 'creating the schema' : 'copying the rows'} — ${body.reason || ''}. The tenant is still on the platform database.`
        )
      });
    }
    res.redirect(303, `/control/tenants/${req.params.id}#database`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/reset-password', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/reset-owner-password`, {})
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? bi(req.locale, 'تم إصدار رابط دخول جديد وإلغاء كلمة المرور القديمة.', 'A new setup link was issued and the old password cleared.')
          : (result.body.error && result.body.error.message_ar) || 'تعذر إعادة التعيين',
      setupUrl: result.status < 400 ? result.body.setup_url : null
    });
    res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:id/setup-link', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenants/${encodeURIComponent(req.params.id)}/setup-link`, {})
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? t(req.locale, 'flash.saved') : 'تعذر إنشاء الرابط',
      setupUrl: result.status < 400 ? result.body.setup_url : null
    });
    res.redirect(303, `/control/tenants/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

// ── Plans ──────────────────────────────────────────────────────────────────
router.get('/plans', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/plans', { query: { all: 1 } }));
    if (!result) return;
    const ctx = await page.ctxFor(req);
    res.type('html').send(views.plansPage(ctx, { plans: result.body.plans }));
  } catch (err) {
    next(err);
  }
});

router.post('/plans/:id', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/plans/${encodeURIComponent(req.params.id)}`, {
        price_monthly: req.body.price_monthly,
        price_annual: req.body.price_annual
      })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? t(req.locale, 'flash.saved') : (result.body.error && result.body.error.message_ar) || 'تعذر الحفظ'
    });
    res.redirect(303, '/control/plans');
  } catch (err) {
    next(err);
  }
});

router.get('/plans/:code', async (req, res, next) => {
  try {
    const [detail, catalog] = await Promise.all([
      callPage(req, res, () => api.get(req, `/api/v1/plans/${encodeURIComponent(req.params.code)}`)),
      api.get(req, '/api/v1/plans/catalog')
    ]);
    if (!detail) return;
    if (detail.status !== 200) {
      return errorView.send(res, detail.status, {
        titleAr: 'الباقة مش موجودة',
        titleEn: 'Plan not found',
        messageAr: 'الباقة دي مش موجودة.',
        messageEn: 'That plan does not exist.'
      });
    }
    const ctx = await page.ctxFor(req);
    res.type('html').send(
      views.planDetail(ctx, { plan: detail.body.plan, features: detail.body.features, catalog: catalog.body.features })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/plans/:code/features', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/plans/${encodeURIComponent(req.params.code)}/features`, {
        feature_key: req.body.feature_key,
        enabled: req.body.enabled === 'on',
        limit_value: req.body.limit_value
      })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? t(req.locale, 'flash.saved') : (result.body.error && result.body.error.message_ar) || 'تعذر الحفظ'
    });
    res.redirect(303, `/control/plans/${req.params.code}`);
  } catch (err) {
    next(err);
  }
});

// ── Settings ───────────────────────────────────────────────────────────────
router.get('/settings', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/settings'));
    if (!result) return;
    const app = await api.get(req, '/api/v1/control/supabase-app');
    const ctx = await page.ctxFor(req);
    res.type('html').send(
      views.settingsPage(ctx, {
        settings: result.body.settings,
        supabaseApp: app.status === 200 ? app.body : null,
        redirectUri: require('../services/tenantDb').oauthRedirectUri()
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/settings/supabase-app', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, '/api/v1/control/supabase-app', {
        client_id: String(req.body.client_id || '').trim(),
        client_secret: String(req.body.client_secret || '').trim()
      })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? bi(req.locale, 'اتحفظ معرّف التطبيق وسره، والسر متخزن مشفر.', "The app's id and secret are saved, and the secret is stored encrypted.")
          : (result.body.error && result.body.error.message_ar) || bi(req.locale, 'تعذر الحفظ', 'It could not be saved')
    });
    res.redirect(303, '/control/settings');
  } catch (err) {
    next(err);
  }
});

router.post('/settings', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/settings', req.body));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? t(req.locale, 'flash.saved') : (result.body.error && result.body.error.message_ar) || 'تعذر الحفظ'
    });
    res.redirect(303, '/control/settings');
  } catch (err) {
    next(err);
  }
});

// ── Audit ──────────────────────────────────────────────────────────────────
router.get('/audit', async (req, res, next) => {
  try {
    const action = String(req.query.action || '');
    const actor = String(req.query.actor || '');
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    const pageNum = Math.max(1, Number(req.query.page || 1));
    const [result, savedRes] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/audit', { query: { action, actor, from, to, page: pageNum, per_page: 50 } })),
      api.get(req, '/api/v1/filters', { query: { resource: 'audit' } })
    ]);
    if (!result) return;
    const ctx = await page.ctxFor(req);
    res.type('html').send(
      views.auditPage(ctx, {
        rows: result.body.data,
        total: result.body.meta.total,
        page: result.body.meta.page,
        pages: result.body.meta.pages,
        action,
        tenantId: null,
        filters: { actor, from, to },
        saved: savedRes.status === 200 ? savedRes.body.data : []
      })
    );
  } catch (err) {
    next(err);
  }
});

// ── Billing ────────────────────────────────────────────────────────────────
router.get('/billing', async (req, res, next) => {
  try {
    const tab = req.query.tab === 'payments' ? 'payments' : 'invoices';
    const q = String(req.query.q || '');
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    const pageNum = Math.max(1, Number(req.query.page || 1));
    const [invoicesRes, paymentsRes, savedRes, requestsRes] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/billing/invoices', { query: { q, from, to, page: pageNum, per_page: 50 } })),
      callPage(req, res, () => api.get(req, '/api/v1/billing/payments', { query: { from, to, page: pageNum, per_page: 50 } })),
      api.get(req, '/api/v1/filters', { query: { resource: 'billing' } }),
      api.get(req, '/api/v1/billing/plan-changes')
    ]);
    if (!invoicesRes || !paymentsRes) return;
    const ctx = await page.ctxFor(req);
    const billingViews = require('../views/billing');
    res.type('html').send(
      views.page(ctx, {
        title: t(req.locale, 'nav.billing'),
        active: 'billing',
        body: billingViews.controlBilling(ctx, {
          invoices: invoicesRes.body.data,
          payments: paymentsRes.body.data,
          meta: invoicesRes.body.meta,
          filters: { q, from, to },
          saved: savedRes.status === 200 ? savedRes.body.data : [],
          requests: requestsRes.status === 200 ? requestsRes.body.requests : [],
          tab
        })
      })
    );
  } catch (err) {
    next(err);
  }
});

// Answering a merchant's plan request. Apply moves the subscription now; reject
// only closes the row, so a merchant never moves himself.
router.post('/billing/plan-changes/:id/apply', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/billing/plan-changes/${encodeURIComponent(req.params.id)}/apply`, {})
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? bi(req.locale, 'تم تطبيق تغيير الباقة.', 'The plan change was applied.')
          : (result.body.error && result.body.error.message_ar) || 'تعذر تطبيق تغيير الباقة'
    });
    res.redirect(303, '/control/billing');
  } catch (err) {
    next(err);
  }
});

router.post('/billing/plan-changes/:id/reject', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/billing/plan-changes/${encodeURIComponent(req.params.id)}/reject`, { note: req.body.note })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? bi(req.locale, 'تم رفض الطلب.', 'The request was rejected.')
          : (result.body.error && result.body.error.message_ar) || 'تعذر رفض الطلب'
    });
    res.redirect(303, '/control/billing');
  } catch (err) {
    next(err);
  }
});

router.get('/billing/:id', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, `/api/v1/billing/invoices/${encodeURIComponent(req.params.id)}`));
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, result.status, {
        titleAr: 'الفاتورة مش موجودة',
        titleEn: 'Invoice not found',
        messageAr: 'الفاتورة دي مش موجودة.',
        messageEn: 'That invoice does not exist.'
      });
    }
    const ctx = await page.ctxFor(req);
    const billingViews = require('../views/billing');
    res.type('html').send(
      views.page(ctx, {
        title: result.body.invoice.number,
        active: 'billing',
        body: billingViews.controlInvoice(ctx, {
          invoice: result.body.invoice,
          canManage: page.can(ctx.me, 'control.billing.manage')
        })
      })
    );
  } catch (err) {
    next(err);
  }
});

/**
 * The two documents the platform issues to a tenant. They are the only printed
 * pages that carry the provider's block: everything a shopper, a cashier or a
 * courier receives carries the tenant's identity and nothing of ours.
 */
router.get('/billing/:id/print', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, `/api/v1/billing/invoices/${encodeURIComponent(req.params.id)}`));
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, result.status, {
        titleAr: 'الفاتورة مش موجودة',
        titleEn: 'Invoice not found',
        messageAr: 'الفاتورة دي مش موجودة.',
        messageEn: 'That invoice does not exist.'
      });
    }
    const printViews = require('../views/print');
    return res.type('html').send(printViews.platformInvoice({ locale: req.locale, invoice: result.body.invoice }));
  } catch (err) {
    return next(err);
  }
});

router.get('/billing/:id/payments/:paymentId/print', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, `/api/v1/billing/invoices/${encodeURIComponent(req.params.id)}`));
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, result.status, {
        titleAr: 'الفاتورة مش موجودة',
        titleEn: 'Invoice not found',
        messageAr: 'الفاتورة دي مش موجودة.',
        messageEn: 'That invoice does not exist.'
      });
    }
    const invoice = result.body.invoice;
    const payment = (invoice.payments || []).find((row) => row.id === req.params.paymentId);
    if (!payment) {
      return errorView.send(res, 404, {
        titleAr: 'الدفعة مش موجودة',
        titleEn: 'Payment not found',
        messageAr: 'الدفعة دي مش موجودة على الفاتورة.',
        messageEn: 'That payment is not on this invoice.'
      });
    }
    const printViews = require('../views/print');
    return res.type('html').send(printViews.platformReceipt({ locale: req.locale, invoice, payment }));
  } catch (err) {
    return next(err);
  }
});

router.post('/billing/:id/payments', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, '/api/v1/billing/payments', {
        invoice_id: req.params.id,
        method: req.body.method,
        reference: req.body.reference,
        amount: req.body.amount
      })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400
        ? bi(req.locale, 'تم تسجيل الدفعة. أكّدها عشان الاشتراك يتفعل.', 'Payment recorded. Confirm it to activate the subscription.')
        : (result.body.error && result.body.error.message_ar) || 'تعذر تسجيل الدفعة'
    });
    res.redirect(303, `/control/billing/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/billing/payments/:id/confirm', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, `/api/v1/billing/payments/${encodeURIComponent(req.params.id)}/confirm`, {}));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400
        ? bi(req.locale, 'تم تأكيد الدفعة وتفعيل الاشتراك.', 'Payment confirmed and the subscription is active.')
        : (result.body.error && result.body.error.message_ar) || 'تعذر تأكيد الدفعة'
    });
    res.redirect(303, req.body.back ? String(req.body.back) : '/control/billing');
  } catch (err) {
    next(err);
  }
});

router.post('/billing/payments/:id/reject', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/billing/payments/${encodeURIComponent(req.params.id)}/reject`, { reason: req.body.reason || 'لم يتم التحقق من التحويل' })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? bi(req.locale, 'تم رفض الدفعة.', 'Payment rejected.') : 'تعذر رفض الدفعة'
    });
    res.redirect(303, req.body.back ? String(req.body.back) : '/control/billing');
  } catch (err) {
    next(err);
  }
});

// ── Saved filters ──────────────────────────────────────────────────────────
const FILTER_PATHS = { registrations: '/control/registrations', tenants: '/control/tenants', audit: '/control/audit' };

router.post('/filters', async (req, res, next) => {
  try {
    const resource = String(req.body.resource || '');
    const query = {};
    for (const [key, value] of Object.entries(req.body)) {
      if (key.startsWith('q_')) query[key.slice(2)] = value;
    }
    const result = await callPage(req, res, () => api.post(req, '/api/v1/filters', { resource, name: req.body.name, query }));
    if (!result) return;
    if (result.status >= 400) {
      http.setFlash(res, { type: 'error', message: (result.body.error && result.body.error.message_ar) || 'تعذر حفظ الفلتر' });
    } else {
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم حفظ الفلتر.', 'Filter saved.') });
    }
    const params = Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
    return res.redirect(303, `${FILTER_PATHS[resource] || '/control'}${params ? `?${params}` : ''}`);
  } catch (err) {
    return next(err);
  }
});

router.post('/filters/:id/delete', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.call(req, 'DELETE', `/api/v1/filters/${encodeURIComponent(req.params.id)}`));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? bi(req.locale, 'تم حذف الفلتر.', 'Filter deleted.') : 'تعذر حذف الفلتر'
    });
    const back = String(req.body.back || '/control');
    return res.redirect(303, back.startsWith('/control') ? back : '/control');
  } catch (err) {
    return next(err);
  }
});

// ── Founder profile ────────────────────────────────────────────────────────
router.get('/profile', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/profile'));
    if (!result) return;
    const ctx = await page.ctxFor(req);
    res.type('html').send(views.profilePage(ctx, { founder: result.body.user }));
  } catch (err) {
    next(err);
  }
});

router.post('/profile', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/profile', req.body));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? t(req.locale, 'flash.saved') : (result.body.error && result.body.error.message_ar) || 'تعذر الحفظ'
    });
    res.redirect(303, '/control/profile');
  } catch (err) {
    next(err);
  }
});

router.post('/profile/password', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/profile/password', req.body));
    if (!result) return;
    if (result.status < 400) {
      sessions.clearSessionCookie(res, 'control');
      http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم تغيير كلمة المرور. سجّل الدخول من جديد.', 'Password changed. Sign in again.') });
      return res.redirect(303, '/control/login');
    }
    http.setFlash(res, {
      type: 'error',
      message: (result.body.error && result.body.error.message_ar) || 'تعذر تغيير كلمة المرور'
    });
    return res.redirect(303, '/control/profile');
  } catch (err) {
    return next(err);
  }
});

// ── Client requests: what came through the company site ───────────────────
// The other end of the request door. A lead is read here, moved along the
// pipeline here, and every move is audited by the API under the Founder's name.
router.get('/leads', async (req, res, next) => {
  try {
    const status = String(req.query.status || '');
    const kind = String(req.query.kind || '');
    const result = await callPage(req, res, () => api.get(req, '/api/v1/leads', { query: { status, kind } }));
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, result.status, {
        titleAr: 'خطأ',
        titleEn: 'Error',
        messageAr: 'تعذر تحميل الطلبات',
        messageEn: 'Could not load the requests'
      });
    }
    const ctx = await page.ctxFor(req);
    ctx.counts = { ...(ctx.counts || {}), leads: (result.body.counts || {}).new || 0 };
    return res.type('html').send(
      companyViews.leadsPage(ctx, {
        leads: result.body.leads || [],
        counts: result.body.counts || {},
        status,
        kind
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/leads/:id', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, `/api/v1/leads/${encodeURIComponent(req.params.id)}`));
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, result.status, {
        titleAr: 'الطلب مش موجود',
        titleEn: 'Request not found',
        messageAr: 'الطلب ده مش موجود.',
        messageEn: 'That request does not exist.'
      });
    }
    const ctx = await page.ctxFor(req);
    return res.type('html').send(companyViews.leadDetail(ctx, { lead: result.body.lead, statuses: result.body.statuses || [] }));
  } catch (err) {
    return next(err);
  }
});

router.post('/leads/:id/status', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/leads/${encodeURIComponent(req.params.id)}/status`, { status: req.body.status })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message:
        result.status < 400
          ? bi(req.locale, 'تم تحديث حالة الطلب.', 'The request state was updated.')
          : (result.body && result.body.error && result.body.error.message_ar) || 'تعذر التحديث'
    });
    return res.redirect(303, `/control/leads/${encodeURIComponent(req.params.id)}`);
  } catch (err) {
    return next(err);
  }
});

// ── Shipping centre (read-only across merchants) ──────────────────────────
router.use('/shipping', require('./controlShipping'));

module.exports = router;
