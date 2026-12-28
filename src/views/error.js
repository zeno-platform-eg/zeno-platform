'use strict';
/** Rendered error responses (HTML for pages, JSON for the API). */
const settings = require('../services/settings');

function render(res, status, opts = {}) {
  const locale = opts.locale || (res.req && res.req.locale) || 'ar';
  const brand = settings.brand();
  // An error inside a customer's own address is rendered as that customer's
  // page, with their identity and no platform chrome at all.
  const tenant = (res.req && res.req.pathTenant) || null;
  const branding = tenant ? require('../services/tenants').branding(tenant.id) : null;
  const tenantView = tenant
    ? {
      slug: tenant.slug,
      name: (branding && branding.display_name) || tenant.name || tenant.slug,
      logo_url: branding && branding.logo_url,
      color: branding && branding.color_primary,
      phone: branding && branding.contact_phone,
      email: branding && branding.contact_email,
      address: branding && branding.address
    }
    : null;
  const page = require('./public').errorPage({
    locale,
    brand,
    status,
    titleAr: opts.titleAr,
    titleEn: opts.titleEn,
    messageAr: opts.messageAr,
    messageEn: opts.messageEn,
    tenant: tenantView
  });
  return page;
}

function send(res, status, opts = {}) {
  const req = res.req;
  if (req && req.path && req.path.startsWith('/api/')) {
    return res.status(status).json({
      error: {
        status,
        code: opts.code || 'error',
        message: opts.messageEn || 'Request failed',
        message_ar: opts.messageAr || 'فشل الطلب'
      }
    });
  }
  return res.status(status).type('html').send(render(res, status, opts));
}

module.exports = { render, send };
