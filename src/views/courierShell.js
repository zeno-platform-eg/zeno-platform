'use strict';
/**
 * The courier portal shell.
 *
 * A courier works from a phone in the street, so this is a phone screen first:
 * one column, big targets, three destinations and nothing else. It belongs to
 * ZENO Ship (same teal accent) but it is not the merchant's Ship workspace: a
 * courier sees his own parcels only.
 */
const { esc, attr } = require('./layout');
const { bi } = require('../core/i18n');

const NAV = [
  { key: 'today', href: '/courier' },
  { key: 'parcels', href: '/courier/orders' },
  { key: 'money', href: '/courier/money' }
];

function navLabel(locale, key) {
  return {
    today: bi(locale, 'يومي', 'My day'),
    parcels: bi(locale, 'الشحنات', 'Parcels'),
    money: bi(locale, 'الفلوس', 'Money')
  }[key];
}

function page({ locale, title, subtitle = '', active = 'today', body, courier, csrf, flash, branding = null }) {
  const brandName = branding && branding.display_name ? branding.display_name : bi(locale, 'الشحن', 'Shipping');
  const brandMark = branding && branding.logo_url
    ? `<img class="cour-logo" src="${attr(branding.logo_url)}" alt="" width="26" height="26">`
    : `<span class="cour-mark">${esc(brandName)}</span>`;
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  const nav = NAV.map(
    (item) =>
      `<a class="cour-nav-item${item.key === active ? ' is-active' : ''}" href="${attr(item.href)}${locale === 'en' ? '?lang=en' : ''}">${esc(navLabel(locale, item.key))}</a>`
  ).join('');
  const flashHtml = flash
    ? `<div class="cour-flash cour-flash-${flash.type === 'ok' ? 'ok' : 'error'}">${esc(flash.message)}</div>`
    : '';
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#071022">
<title>${esc(title)} · ${esc(brandName)}</title>
<link rel="stylesheet" href="/assets/styles.css">
<link rel="stylesheet" href="/assets/courier.css">
<link rel="stylesheet" href="/assets/brand.css">
<link rel="stylesheet" href="/assets/ui.css">
<link rel="stylesheet" href="/theme.css${branding && branding.tenant_id ? `?t=${encodeURIComponent(branding.tenant_id)}` : ''}">
</head>
<body class="courier">
<header class="cour-bar">
  <div class="cour-bar-inner">
    <div class="cour-brand">
      ${brandMark}
      <span class="cour-word-ar">${esc(bi(locale, 'بوابة المندوب', 'Courier portal'))}</span>
    </div>
    <form method="post" action="/courier/logout" class="cour-logout-form">
      <input type="hidden" name="_csrf" value="${attr(csrf || '')}">
      <button class="cour-logout" type="submit">${esc(bi(locale, 'خروج', 'Sign out'))}</button>
    </form>
  </div>
  <nav class="cour-nav" aria-label="${attr(bi(locale, 'تنقل بوابة المندوب', 'Courier navigation'))}">${nav}</nav>
</header>
<main class="cour-main">
  <div class="cour-head">
    <h1>${esc(title)}</h1>
    ${subtitle ? `<p>${esc(subtitle)}</p>` : ''}
    ${courier ? `<span class="cour-who">${esc(courier.name || '')}</span>` : ''}
  </div>
  ${flashHtml}
  ${body}
</main>
</body>
</html>`;
}

module.exports = { page, NAV };
