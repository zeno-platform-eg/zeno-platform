'use strict';
/**
 * The tenant's own address.
 *
 * Each company gets a path on the same deployment — /<slug>/app, /<slug>/ship —
 * and that path is the thing the platform owner hands over. Two rules hold:
 *
 *   · the slug decides which tenant the address belongs to, and an unknown slug
 *     is a 404 rather than a guess;
 *   · a session only opens the address of the tenant it belongs to. Signing in at
 *     one tenant's address never opens another's, even with the same person.
 *
 * The workspace and Ship routers are mounted again under this prefix, so the
 * screens are the same screens and there is no second implementation.
 */
const express = require('express');
const tenants = require('../services/tenants');
const sessions = require('../core/sessions');

const router = express.Router();

/** Resolve :slug to a tenant, or stop. */
function resolve(req, res, next) {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const tenant = slug ? tenants.getBySlug(slug) : null;
  if (!tenant) return next('router');
  req.pathTenant = tenant;
  return next();
}

/** A session may only open the address of the tenant it was issued for. */
function bound(surface) {
  return (req, res, next) => {
    const tenant = req.pathTenant;
    // Signing in is how a person gets a session, so this route cannot need one.
    const path = String(req.path || '');
    if (path === '/login' || path === '/logout' || path.startsWith('/login')) return next();
    if (!req.session || !req.session.tenantId) {
      return res.redirect(302, `/${tenant.slug}/${surface}/login`);
    }
    if (String(req.session.tenantId) !== String(tenant.id)) {
      // A session for another tenant is not a login here: it is sent to this
      // address's own sign-in, and it is not told why.
      sessions.clearSessionCookie(res, surface);
      return res.redirect(302, `/${tenant.slug}/${surface}/login`);
    }
    return next();
  };
}

function mount(surface, viewRouter) {
  // The session is loaded before the guard: the guard's whole job is to compare
  // the session's tenant with the address's tenant, so it cannot run first.
  router.use(`/:slug/${surface}`, resolve, sessions.load(surface), bound(surface), viewRouter);
}

module.exports = { router, mount, resolve, bound };
