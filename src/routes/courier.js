'use strict';
/**
 * The courier portal.
 *
 * Its own URL space and its own session surface. A courier signs in with the
 * phone and PIN his store gave him and sees only the parcels assigned to him:
 * no workspace, no prices, no other courier's round. The screens read through
 * the courier endpoints over loopback, so the same session and the same
 * tenant scoping that guard the API guard the pages.
 */
const express = require('express');
const http = require('../core/http');
const api = require('../core/internalApi');
const sessions = require('../core/sessions');
const shell = require('../views/courierShell');
const views = require('../views/courier');
const errorView = require('../views/error');
const { bi } = require('../core/i18n');
const tenants = require('../services/tenants');

const router = express.Router();

router.use(sessions.load('courier'));
router.use((req, res, next) => {
  req.flash = http.readFlash(req, res);
  req.csrf = req.session ? req.session.csrfToken : '';
  next();
});

function locale(req) {
  return req.locale || 'ar';
}

/** The tenant's own identity, so the portal is theirs and not ZENO's. */
function brandingOf(req) {
  const tenantId = (req.courier && req.courier.tenantId) || (req.session && req.session.tenantId);
  return tenantId ? tenants.branding(tenantId) : null;
}

// ── Sign-in ────────────────────────────────────────────────────────────────
router.get('/login', (req, res) => {
  if (req.courier) return res.redirect('/courier');
  const csrf = http.publicCsrf(req, res);
  return res.type('html').send(views.loginPage({ locale: locale(req), csrf }));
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
    const result = await api.post(req, '/api/v1/courier/auth/login', {
      phone: String(req.body.phone || ''),
      pin: String(req.body.pin || '')
    });
    if (result.status !== 200) {
      const csrf = http.publicCsrf(req, res);
      const err = (result.body && result.body.error) || {};
      return res.status(401).type('html').send(
        views.loginPage({
          locale: locale(req),
          csrf,
          phone: String(req.body.phone || ''),
          error: req.locale === 'en' ? err.message : err.message_ar
        })
      );
    }
    api.forwardCookies(result, res);
    return res.redirect(303, '/courier');
  } catch (err) {
    return next(err);
  }
});

// ── Everything below needs a courier session ───────────────────────────────
router.use((req, res, next) => {
  if (!req.courier) return res.redirect(`/courier/login?next=${encodeURIComponent(req.originalUrl || '/courier')}`);
  return next();
});

router.post('/logout', async (req, res, next) => {
  try {
    if (req.body._csrf !== (req.session && req.session.csrfToken)) return res.redirect(303, '/courier');
    await api.post(req, '/api/v1/courier/auth/logout', {});
    sessions.clearSessionCookie(res, 'courier');
    return res.redirect(303, '/courier/login');
  } catch (err) {
    return next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const result = await api.get(req, '/api/v1/courier/me');
    if (result.status === 401 || result.status === 403) return res.redirect('/courier/login');
    if (result.status !== 200) throw new Error(`courier/me failed: ${result.status}`);
    const body = result.body;
    return res.type('html').send(
      shell.page({
        locale: locale(req),
        title: bi(req.locale, 'يومي', 'My day'),
        subtitle: bi(req.locale, 'شحناتك النهاردة واللي لسه معاك', "Today's parcels and what you still hold"),
        active: 'today',
        courier: body.courier,
        branding: brandingOf(req),
        csrf: req.csrf,
        flash: req.flash,
        body: views.todayPage({
          locale: locale(req),
          courier: body.courier,
          today: body.today,
          open: body.open,
          carried: body.carried
        })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/orders', async (req, res, next) => {
  try {
    const result = await api.get(req, '/api/v1/courier/shipments');
    if (result.status === 401 || result.status === 403) return res.redirect('/courier/login');
    if (result.status !== 200) throw new Error(`courier/shipments failed: ${result.status}`);
    return res.type('html').send(
      shell.page({
        locale: locale(req),
        title: bi(req.locale, 'شحناتي', 'My parcels'),
        subtitle: bi(req.locale, 'كل شحنة اتسلّمت لك وحالتها', 'Every parcel assigned to you and where it stands'),
        active: 'parcels',
        courier: req.courier,
        branding: brandingOf(req),
        csrf: req.csrf,
        flash: req.flash,
        body: views.ordersPage({ locale: locale(req), shipments: result.body.shipments })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/orders/:id/status', async (req, res, next) => {
  try {
    const result = await api.post(req, `/api/v1/courier/shipments/${encodeURIComponent(req.params.id)}/status`, {
      status: String(req.body.status || ''),
      note: String(req.body.note || ''),
      collected: req.body.collected === undefined ? undefined : req.body.collected
    });
    if (result.status === 200) {
      const labels = {
        delivered: [bi(req.locale, 'اتسجلت: اتسلّمت.', 'Recorded as delivered.')],
        refused: [bi(req.locale, 'اتسجلت: العميل رفض.', 'Recorded as refused.')],
        postponed: [bi(req.locale, 'اتسجلت: مؤجلة.', 'Recorded as postponed.')]
      };
      const message = (labels[String(req.body.status)] || [bi(req.locale, 'اتسجلت الحالة.', 'Status recorded.')])[0];
      http.setFlash(res, { type: 'ok', message });
    } else {
      const err = (result.body && result.body.error) || {};
      http.setFlash(res, { type: 'error', message: (req.locale === 'en' ? err.message : err.message_ar) || 'تعذر تسجيل الحالة.' });
    }
    return res.redirect(303, '/courier');
  } catch (err) {
    return next(err);
  }
});

router.get('/money', async (req, res, next) => {
  try {
    const result = await api.get(req, '/api/v1/courier/money');
    if (result.status === 401 || result.status === 403) return res.redirect('/courier/login');
    if (result.status !== 200) throw new Error(`courier/money failed: ${result.status}`);
    return res.type('html').send(
      shell.page({
        locale: locale(req),
        title: bi(req.locale, 'فلوسي', 'My money'),
        subtitle: bi(req.locale, 'اللي حصّلته وعمولتك واللي بترجّعه', 'What you collected, your commission and what you hand back'),
        active: 'money',
        courier: result.body.courier,
        branding: brandingOf(req),
        csrf: req.csrf,
        flash: req.flash,
        body: views.moneyPage({ locale: locale(req), money: result.body.money, delivered: result.body.delivered })
      })
    );
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
