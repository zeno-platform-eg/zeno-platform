'use strict';
/** Rendered error responses (HTML for pages, JSON for the API). */
const settings = require('../services/settings');

function render(res, status, opts = {}) {
  const locale = opts.locale || (res.req && res.req.locale) || 'ar';
  const brand = settings.brand();
  const page = require('./public').errorPage({
    locale,
    brand,
    status,
    titleAr: opts.titleAr,
    titleEn: opts.titleEn,
    messageAr: opts.messageAr,
    messageEn: opts.messageEn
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
