'use strict';
/**
 * ZENO Ship: its own system.
 *
 * Separate sign-in, separate shell, separate URL space and a permission of its
 * own. A merchant whose account has no shipping access cannot reach a single
 * route here even by typing the URL — the refusal comes from the server, not
 * from a hidden link.
 */
const express = require('express');
const http = require('../core/http');
const api = require('../core/internalApi');
const rbac = require('../core/rbac');
const errorView = require('../views/error');
const publicViews = require('../views/public');
const shipShell = require('../views/shipShell');
const page = require('./pageContext');
const sessions = require('../core/sessions');
const { bi } = require('../core/i18n');

const router = express.Router();

const ACCESS = 'app.shipping.carriers';

function refused(res, locale) {
  return errorView.send(res, 403, {
    titleAr: 'مش عندك صلاحية الشحن',
    titleEn: 'No shipping access',
    messageAr: 'الحساب ده مش عنده صلاحية نظام الشحن. اطلب من صاحب المتجر إنه يفعّلها لك.',
    messageEn: 'This account has no access to the shipping system. Ask the store owner to grant it.'
  });
}

router.use(sessions.load('app'));
router.use((req, res, next) => {
  req.flash = http.readFlash(req, res);
  req.csrf = req.session ? req.session.csrfToken : '';
  next();
});

// ── Sign-in ────────────────────────────────────────────────────────────────
router.get('/login', async (req, res, next) => {
  try {
    const identity = await page.me(req);
    if (identity && identity.tenant) {
      return (identity.permissions || []).includes(ACCESS) ? res.redirect('/ship') : refused(res, req.locale);
    }
    // A live session that the API does not describe here still counts: it is the
    // same browser, the same cookie and the same permission table.
    if (req.session && req.tenant && rbac.can(req, ACCESS)) return res.redirect('/ship');
    // A shipping company signs in on its own address, on its own page: its logo,
    // its name, its colours. Nothing of the platform appears there.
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
    const brandRes = await api.get(req, '/api/v1/public/brand');
    return res.type('html').send(publicViews.loginPage({ locale: req.locale, brand: brandRes.body.brand, surface: 'ship', csrf }));
  } catch (err) {
    return next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    // The sign-in form is bound to the page token cookie, the same way every
    // other anonymous form in ZENO is (a visitor has no session yet).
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
      surface: 'app',
      role: String(req.body.role || ''),
      system: 'ship',
      tenantSlug: req.pathTenant ? req.pathTenant.slug : ''
    });
    const err = (result.body && result.body.error) || {};
    const message = (req.locale === 'en' ? err.message : err.message_ar) || (req.locale === 'en' ? 'Incorrect email or password.' : 'البريد أو كلمة المرور غير صحيحة.');
    if (result.status !== 200) {
      const csrf = http.publicCsrf(req, res);
      if (req.pathTenant) {
        const tenantsService = require('../services/tenants');
        return res.status(401).type('html').send(
          publicViews.tenantLoginPage({
            locale: req.locale,
            tenant: req.pathTenant,
            branding: tenantsService.branding(req.pathTenant.id),
            csrf,
            email: String(req.body.email || ''),
            error: message,
            action: req.originalUrl.split('?')[0]
          })
        );
      }
      const brandRes = await api.get(req, '/api/v1/public/brand');
      return res.status(401).type('html').send(
        publicViews.loginPage({
          locale: req.locale,
          brand: brandRes.body.brand,
          surface: 'ship',
          email: String(req.body.email || ''),
          error: message,
          csrf
        })
      );
    }
    api.forwardCookies(result, res);
    // The guard below decides who may enter Ship, on the very next request,
    // with the session this sign-in just established. Checking here would read
    // the identity before the new session is visible to the internal call.
    return res.redirect(303, req.pathTenant ? `/${req.pathTenant.slug}/ship` : '/ship');
  } catch (err) {
    return next(err);
  }
});

router.post('/logout', async (req, res, next) => {
  try {
    if (!http.verifyPublicCsrf(req)) return res.redirect(303, '/ship/login');
    await api.post(req, '/api/v1/auth/logout', {});
    return res.redirect(303, '/ship/login');
  } catch (err) {
    return next(err);
  }
});

// ── The guard: every other route needs the shipping permission ─────────────
router.use(async (req, res, next) => {
  try {
    const identity = await page.me(req);
    if (!identity || !identity.tenant) {
      // The Ship area is mounted outside the store workspace, and the API's
      // answer can come back empty here even when the browser holds a live
      // session that the workspace itself accepts. The session this router has
      // already loaded is that same session, so the shipping permission is
      // checked against it rather than bouncing the merchant to a sign-in page
      // he has already passed.
      if (req.session && req.tenant && rbac.can(req, ACCESS)) {
        req.shipIdentity = {
          tenant: req.tenant,
          user: req.user,
          role: req.membership ? req.membership.role_key : null,
          permissions: [...rbac.effectivePermissions(req)]
        };
        return next();
      }
      return res.redirect(`/ship/login?next=${encodeURIComponent(req.originalUrl || '/ship')}`);
    }
    if (!(identity.permissions || []).includes(ACCESS)) {
      return refused(res, req.locale);
    }
    req.shipIdentity = identity;
    return next();
  } catch (err) {
    return next(err);
  }
});

/** A page helper so every Ship screen is wrapped by the Ship shell. */
function shipPage(ctx, options) {
  return shipShell.page(ctx, options);
}

// The existing shipping screens, moved behind the Ship entry point.
router.use(async (req, res, next) => {
  req.shipPage = shipPage;
  return next();
});
router.use('/', require('./shippingDashboard'));
router.use('/', require('./shipping'));
router.use('/', require('./shippingReturns'));

module.exports = router;
