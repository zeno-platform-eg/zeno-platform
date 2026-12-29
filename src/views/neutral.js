'use strict';
/**
 * A page for an address that is not there.
 *
 * When a client mistypes his own address, the page he lands on must not be ours.
 * Nothing of ZENO appears here: no lockup, no platform navigation, no link back to
 * the platform's own home. When the address belongs to a tenant we know, his name
 * is on the page and the one thing he needs, the door to his own sign-in. When the
 * address belongs to nobody, the page is plain and says only that.
 */
const { esc, attr } = require('./layout');
const { bi } = require('../core/i18n');
const { tenantLoginPath } = require('../core/tenant-paths');

function body({ locale, tenant }) {
  const title = bi(locale, 'الصفحة مش موجودة', 'Page not found');
  const name = tenant ? tenant.name : '';
  const door = tenant ? tenantLoginPath(tenant.slug) : '';
  return `<!doctype html>
<html lang="${locale}" dir="${locale === 'en' ? 'ltr' : 'rtl'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(tenant ? `${title} · ${name}` : title)}</title>
<link rel="stylesheet" href="/assets/styles.css">
</head>
<body class="page-auth">
<div class="tlogin">
  <div class="tlogin-card">
    <div class="tlogin-brand">
      ${tenant ? `<span class="tlogin-initial">${esc(String(name || 'Z').trim().charAt(0))}</span>` : ''}
      <h1>${esc(tenant ? name : title)}</h1>
      <p>${esc(bi(locale, 'الرابط اللي فتحته مش موجود على العنوان ده.', 'The address you opened does not exist here.'))}</p>
    </div>
    <p class="tlogin-note">${esc(bi(locale, 'راجع الرابط، أو استخدم رابط شركتك اللي وصلك.', 'Check the link, or use the address your company sent you.'))}</p>
    ${tenant ? `<a class="btn btn-primary btn-block" href="${attr(door)}">${esc(bi(locale, 'صفحة الدخول', 'Sign-in page'))}</a>` : ''}
  </div>
</div>
</body>
</html>`;
}

/** Send the page with a status. Nothing of the platform's chrome is in it. */
function send(res, { locale = 'ar', tenant = null, status = 404 } = {}) {
  return res.status(status).type('html').send(body({ locale, tenant }));
}

module.exports = { send, body };
