'use strict';
/**
 * The tenant's own address.
 *
 * Each company gets a path on the same deployment — /<slug>/login, /<slug>/app,
 * /<slug>/ship — and that path is the thing the platform owner hands over. Three
 * rules hold:
 *
 *   · the slug decides which tenant the address belongs to, and an unknown slug
 *     is a 404 rather than a guess;
 *   · a session only opens the address of the tenant it belongs to. Signing in at
 *     one tenant's address never opens another's, even with the same person;
 *   · every tenant type signs in on its own branded page. Store, seller, shipping
 *     company or anything else: the page carries that customer's logo, name and
 *     colours and nothing of the platform's.
 *
 * The workspace and Ship routers are mounted again under this prefix, so the
 * screens are the same screens and there is no second implementation.
 */
const express = require('express');
const tenants = require('../services/tenants');
const sessions = require('../core/sessions');
const http = require('../core/http');
const api = require('../core/internalApi');
const publicViews = require('../views/public');
const errorView = require('../views/error');
const neutral = require('../views/neutral');
const { tenantLoginPath } = require('../core/tenant-paths');

const router = express.Router();

/** Resolve :slug to a tenant, or stop on a page that is not ours. */
function resolve(req, res, next) {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const tenant = slug ? tenants.getBySlug(slug) : null;
  // An address under a tenant path that belongs to no tenant never reaches the
  // platform's own 404: the visitor sees a plain page with nothing of ours on it.
  if (!tenant) return neutral.send(res, { locale: req.locale, tenant: null, status: 404 });
  req.pathTenant = tenant;
  return next();
}

/**
 * Which cookie a surface signs in with. The Ship screens read the workspace
 * session (one account, one session), so its guard must load the same cookie
 * the Ship router loads — a cookie named after the surface left /<slug>/ship
 * with no session at all and bounced every visitor back to sign-in.
 */
function cookieFor(surface) {
  return surface === 'ship' ? 'app' : surface;
}

/** Where a customer of this tenant lands once signed in. */
function homeFor(tenant) {
  return /\/ship\/?$/.test(String(tenant.access_url || '')) ? `/${tenant.slug}/ship` : `/${tenant.slug}/app`;
}

/** A session may only open the address of the tenant it was issued for. */
function bound(surface) {
  return (req, res, next) => {
    const tenant = req.pathTenant;
    // Signing in is how a person gets a session, so this route cannot need one.
    const path = String(req.path || '');
    if (path === '/login' || path === '/logout' || path.startsWith('/login')) return next();
    if (!req.session || !req.session.tenantId) {
      return res.redirect(302, tenantLoginPath(tenant.slug, surface));
    }
    if (String(req.session.tenantId) !== String(tenant.id)) {
      // A session for another tenant is not a login here: it is sent to this
      // address's own sign-in, and it is not told why.
      sessions.clearSessionCookie(res, cookieFor(surface));
      return res.redirect(302, tenantLoginPath(tenant.slug, surface));
    }
    return next();
  };
}

function mount(surface, viewRouter) {
  // The session is loaded before the guard: the guard's whole job is to compare
  // the session's tenant with the address's tenant, so it cannot run first.
  // The last handler answers whatever the surface router did not: a path under
  // this tenant's own address is that tenant's page, not the platform's.
  router.use(`/:slug/${surface}`, resolve, sessions.load(cookieFor(surface)), bound(surface), viewRouter, (req, res) =>
    neutral.send(res, { locale: req.locale, tenant: req.pathTenant, status: 404 })
  );
}

/** The branded sign-in page of one tenant, on that tenant's own address. */
function tenantLoginView(req, res, tenant, extra = {}) {
  return publicViews.tenantLoginPage({
    locale: req.locale,
    tenant,
    branding: tenants.branding(tenant.id),
    csrf: http.publicCsrf(req, res),
    next: String((req.query && req.query.next) || ''),
    action: String(req.path || `/${tenant.slug}/login`),
    system: /\/ship\//.test(String(req.path || '')) ? 'ship' : 'app',
    role: String((req.body && req.body.role) || (req.query && req.query.role) || ''),
    ...extra
  });
}

// ── The customer's own sign-in, for every type of customer ────────────────
router.get('/:slug/login', resolve, (req, res) => {
  res.type('html').send(tenantLoginView(req, res, req.pathTenant));
});

router.post('/:slug/login', resolve, async (req, res, next) => {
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
      surface: 'app',
      // The door is part of the credential: without it the check never runs.
      role: String(req.body.role || ''),
      system: /\/ship\//.test(String(req.path || '')) ? 'ship' : 'app',
      tenantSlug: req.pathTenant ? req.pathTenant.slug : ''
    });
    if (result.status !== 200) {
      if (result.status === 429) return http.tooMany(res, 60);
      const err = (result.body && result.body.error) || {};
      return res.status(401).type('html').send(
        tenantLoginView(req, res, req.pathTenant, {
          email: String(req.body.email || ''),
          error: (req.locale === 'en' ? err.message : err.message_ar) || (req.locale === 'en' ? 'Incorrect email or password.' : 'البريد أو كلمة المرور غير صحيحة.')
        })
      );
    }
    api.forwardCookies(result, res);
    const want = String(req.body.next || '');
    return res.redirect(303, want.startsWith('/') ? want : homeFor(req.pathTenant));
  } catch (err) {
    return next(err);
  }
});

/**
 * The bare address goes to the customer's own system.
 *
 * This is the one place that must not answer for an unknown slug: mounted at
 * the root, it sees every single-segment path, so /pricing and /register reach
 * it too. When the slug belongs to no tenant the request falls through to the
 * platform's own routes, which is where those pages live. The tenant-shaped
 * paths (a login, a surface) still answer with the neutral page.
 */
router.get('/:slug', (req, res, next) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const tenant = slug ? tenants.getBySlug(slug) : null;
  if (!tenant) return next('router');
  return res.redirect(302, homeFor(tenant));
});

module.exports = { router, mount, resolve, bound, homeFor };
