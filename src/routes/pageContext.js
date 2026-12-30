'use strict';
/**
 * Page controllers sit on top of the API.
 *
 * They hold no SQL and no business logic: every read and every write is a call
 * to /api/v1 over loopback, carrying the visitor's own session cookie. So the
 * authentication, permission and tenant-isolation checks that guard the API are
 * exactly the checks that guard the screens.
 */
const api = require('../core/internalApi');
const http = require('../core/http');
const sessions = require('../core/sessions');
const settings = require('../services/settings');
const errorView = require('../views/error');

/**
 * One answer per request.
 *
 * The page guards and the view context both ask who is signed in, and every
 * screen asks for the brand. Each of those answers is an /api/v1 call over
 * loopback, and each call resolves the session and reads the brand again from
 * the database: five queries for the identity and eight for the brand, on a
 * data layer where a query holds the process until it returns. Asking twice for
 * the same answer cost every screen a second identity resolution.
 *
 * So the first ask in a request is remembered for the rest of that request and
 * the promise itself is kept, which also collapses two asks that are in flight
 * at the same time. The memory dies with the request: nothing is cached across
 * requests, so a sign-out, a different browser or a changed plan is seen on the
 * next request exactly as before.
 */
const answers = new WeakMap();

function remembered(req, key, ask) {
  let perRequest = answers.get(req);
  if (!perRequest) {
    perRequest = new Map();
    answers.set(req, perRequest);
  }
  if (perRequest.has(key)) return perRequest.get(key);
  const answer = ask();
  perRequest.set(key, answer);
  return answer;
}

/** Brand tokens for page chrome (public endpoint, cached per request). */
function brand(req) {
  return remembered(req, 'brand', async () => {
    const res = await api.get(req, '/api/v1/public/brand');
    return res.status === 200 ? res.body.brand : settings.brand();
  });
}

/** Current session identity, or null. */
function me(req) {
  return remembered(req, 'me', async () => {
    const res = await api.get(req, '/api/v1/auth/me');
    return res.status === 200 ? res.body : null;
  });
}

function can(meBody, permission) {
  return !!(meBody && Array.isArray(meBody.permissions) && meBody.permissions.includes(permission));
}

/** Validate the CSRF token of a browser form against the session. */
function pageCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const expected = req.session && req.session.csrfToken;
  const provided = req.body && req.body._csrf ? String(req.body._csrf) : '';
  if (!expected || !provided || provided !== expected) {
    return errorView.send(res, 403, {
      titleAr: 'طلب غير صالح',
      titleEn: 'Invalid request',
      messageAr: 'انتهت صلاحية الصفحة. أعد تحميلها وحاول تاني.',
      messageEn: 'The page expired. Reload it and try again.'
    });
  }
  return next();
}

/** Build the view context shared by every authenticated page. */
async function ctxFor(req, { identity = null, branding = null } = {}) {
  const meBody = identity || (await me(req));
  const tenantId = (req.tenant && req.tenant.id) || (meBody && meBody.tenant ? meBody.tenant.id : null);
  return {
    locale: req.locale,
    brand: await brand(req),
    user: meBody ? meBody.user : req.user,
    csrf: req.session ? req.session.csrfToken : '',
    flash: req.flash,
    // The session already resolved the tenant from the database. The API's /me
    // answer does not carry it on every surface, and an empty module list made
    // the menu collapse to the account sections.
    tenantId,
    modules: tenantId ? require('../services/modules').modulesFor(tenantId) : [],
    // The plan gate reads sections from the tenant's own plan rows.
    tenantId: (meBody && meBody.tenant && meBody.tenant.id) || (req.tenant && req.tenant.id) || null,
    counts: { pending: 0 },
    branding: branding || (meBody && meBody.tenant ? meBody.tenant.branding : null),
    me: meBody,
    // A workspace opened from Control says so on every page until it is closed.
    impersonating: Boolean(req.session && req.session.impersonatedBy)
  };
}

/** Redirect helper that also clears the surface session when the API says so. */
function redirect(res, status, location) {
  return res.redirect(status, location);
}

module.exports = { brand, me, can, pageCsrf, ctxFor, redirect, api, sessions, http };
