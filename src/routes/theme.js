'use strict';
/**
 * Tenant theme tokens as a same-origin stylesheet.
 *
 * The page CSP is `style-src 'self'`, so a `<style>` block is dropped by the
 * browser and every tenant's brand colours silently fell back to the platform
 * navy. A same-origin CSS file is allowed, so the tokens are served here.
 */
const express = require('express');
const tenants = require('../services/tenants');
const store = require('../services/store');
const modules = require('../services/modules');
const logoColor = require('../services/logoColor');
const path = require('node:path');

const HEX = /^#[0-9a-fA-F]{3,8}$/;
const DEFAULT = {
  primary: '#0F2A47',
  secondary: '#1B6BFF',
  accent: '#22D3EE'
};
// Ink written on a merchant's own colour. Two values only, so a merchant who
// picks a pale yellow still gets readable text instead of white on white.
const INK_DARK = '#04101f';
const INK_LIGHT = '#ffffff';
// The bar that says Control is inside a customer's account. Its two colours are
// the platform's own; the ink written on it is derived from them here, so a
// change to either colour can never leave white text on a pale strip.
const IMPERSONATION = { from: '#67e8f9', to: '#38bdf8' };
// The panel's own dark surface: the colour a merchant's accent has to read against.
const PANEL_SURFACE = '#0b1424';

function color(value, fallback) {
  return typeof value === 'string' && HEX.test(value.trim()) ? value.trim() : fallback;
}

/** Expand #abc to #aabbcc and drop any alpha, so the maths below always works. */
function rgbOf(value) {
  const clean = String(value || '').replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.slice(0, 6);
  if (full.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

/** WCAG relative luminance of a colour, or null when it is not a colour. */
function luminance(value) {
  const rgb = rgbOf(value);
  if (!rgb) return null;
  const [r, g, b] = rgb
    .map((channel) => channel / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The readable ink for a background colour: dark ink on a light colour, white
 * on a dark one. Anything unreadable (or not a colour) falls back to white,
 * which is what every one of these surfaces shipped with.
 */
function inkFor(value) {
  const l = luminance(value);
  if (l === null) return INK_LIGHT;
  return l > 0.42 ? INK_DARK : INK_LIGHT;
}

/** Contrast ratio between two relative luminances. */
function contrast(a, b) {
  const hi = Math.max(a, b) + 0.05;
  const lo = Math.min(a, b) + 0.05;
  return hi / lo;
}

/**
 * A usable version of a merchant's colour for text and icons on the panel's own
 * dark surface. His stored value is never touched: when the colour is too close
 * to the surface to read, this walks it toward white until it clears 3:1, which
 * is what makes a black or a near-black accent legible on a dark bar instead of
 * invisible. Anything already readable comes back unchanged.
 */
function usableOn(value, surface = PANEL_SURFACE, minRatio = 3) {
  const base = color(value, null);
  if (!base) return value;
  const surfaceL = luminance(surface);
  if (surfaceL === null) return base;
  if (contrast(luminance(base), surfaceL) >= minRatio) return base;
  const rgb = rgbOf(base);
  for (let step = 1; step <= 10; step += 1) {
    const p = step / 10;
    const mixed = rgb.map((channel) => Math.round(channel + (255 - channel) * p));
    const hex = `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
    if (contrast(luminance(hex), surfaceL) >= minRatio) return hex;
  }
  return INK_LIGHT;
}

/**
 * A merchant's colour made readable as text on a light surface, the white product
 * card. His stored value is never touched: a white or pale primary is walked
 * toward the dark ink until it clears 4.5:1, so a price can never be white on
 * white. Anything already readable comes back unchanged.
 */
function readableOnLight(value, surface = '#ffffff', minRatio = 4.5) {
  const base = color(value, null);
  if (!base) return value;
  const surfaceL = luminance(surface);
  if (surfaceL === null) return base;
  if (contrast(luminance(base), surfaceL) >= minRatio) return base;
  const rgb = rgbOf(base);
  const dark = rgbOf(INK_DARK);
  for (let step = 1; step <= 10; step += 1) {
    const p = step / 10;
    const mixed = rgb.map((channel, i) => Math.round(channel + (dark[i] - channel) * p));
    const hex = `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
    if (contrast(luminance(hex), surfaceL) >= minRatio) return hex;
  }
  return INK_DARK;
}

function resolveTenant(req) {
  const fromSession = req.session && req.session.tenantId;
  if (fromSession) return String(fromSession);
  const asked = typeof req.query.t === 'string' ? req.query.t.trim() : '';
  if (!asked || !/^[A-Za-z0-9_-]{1,64}$/.test(asked)) return null;
  if (tenants.get(asked)) return asked;
  const bySlug = tenants.getBySlug(asked);
  if (bySlug) return bySlug.id;
  // A public store address is the store's slug, not the tenant's.
  const shop = store.storeBySlug(asked);
  return shop ? shop.tenant_id : null;
}

function theme(req, res) {
  const tenantId = resolveTenant(req);
  const brand = tenantId ? tenants.branding(tenantId) || {} : {};
  // The shop's own colours live in its store settings; the workspace chrome
  // uses the tenant branding. Reading the store's values here is what makes the
  // colour a merchant picks on the store settings screen actually show up in
  // the shop, instead of being stored and ignored.
  let shop = null;
  let runsStore = false;
  if (tenantId) {
    try {
      shop = store.getSettings(tenantId);
    } catch (err) {
      // A merchant who keeps his own database must still get a themed page when
      // that database is unreachable: the branding colours below cover it.
      shop = null;
    }
    try {
      runsStore = modules.modulesFor(tenantId).includes('store');
    } catch (err) {
      // No module answer: a store row is the next best evidence of a store.
      runsStore = !!(shop && shop.theme_primary);
    }
  }
  const shopPrimary = shop && shop.theme_primary ? shop.theme_primary : brand.color_primary;
  const shopAccent = shop && shop.theme_accent ? shop.theme_accent : brand.color_secondary;
  // The logo decides the accent when there is one: white label means their mark
  // sets the colour. A logo we cannot read falls back to the colour they chose.
  let accentFromLogo = null;
  if (brand.logo_url && !String(brand.logo_url).startsWith('/brand/')) {
    const file = logoColor.localPathFor(brand.logo_url, path.join(__dirname, '..', 'public'));
    if (file) accentFromLogo = logoColor.dominant(file);
  }
  const accent = accentFromLogo || color(brand.color_accent, DEFAULT.accent);

  // ── The merchant's workspace ─────────────────────────────────────────────
  // One identity paints the workspace: the store's own colours when he runs a
  // store, the company identity when he does not (a shipping-only tenant has no
  // store row). Either way the shell reads --ui-* and nothing else, so a colour
  // he picks on a settings screen reaches the panel instead of the settings row.
  // Only a tenant who actually runs a store is painted by his shop's colours.
  // A shipping-only tenant keeps a leftover store row from the seed, and that
  // row must never paint over the red and black he set as his company identity.
  const uiPrimary = color(runsStore && shop && shop.theme_primary ? shop.theme_primary : brand.color_primary, DEFAULT.primary);
  const uiSecondary = color(runsStore && shop && shop.theme_accent ? shop.theme_accent : brand.color_secondary, DEFAULT.secondary);
  // A store tenant's accent is the store's accent. The logo-derived colour
  // belongs to the company identity, and it must not land in the middle of a
  // merchant's own button.
  const uiAccent = color(runsStore && shop && shop.theme_accent ? shop.theme_accent : accent, DEFAULT.accent);
  // Dark ink only when it is readable on both stops of the bar's gradient.
  const impInk =
    inkFor(IMPERSONATION.from) === INK_DARK && inkFor(IMPERSONATION.to) === INK_DARK ? INK_DARK : INK_LIGHT;
  const css = [
    ':root{',
    `--imp-from:${IMPERSONATION.from};`,
    `--imp-to:${IMPERSONATION.to};`,
    `--imp-ink:${impInk};`,
    `--tb-primary:${color(brand.color_primary, DEFAULT.primary)};`,
    `--tb-secondary:${color(brand.color_secondary, DEFAULT.secondary)};`,
    `--tb-accent:${accent};`,
    `--tb-accent-source:${accentFromLogo ? 'logo' : 'settings'};`,
    `--tb-on-primary:${inkFor(brand.color_primary)};`,
    `--tb-on-secondary:${inkFor(brand.color_secondary)};`,
    `--shop-primary:${color(shopPrimary, DEFAULT.primary)};`,
    `--shop-accent:${color(shopAccent, DEFAULT.secondary)};`,
    `--shop-on-primary:${inkFor(shopPrimary)};`,
    `--shop-on-accent:${inkFor(shopAccent)};`,
    `--shop-primary-ink:${readableOnLight(shopPrimary)};`,
    `--ui-primary:${uiPrimary};`,
    `--ui-secondary:${uiSecondary};`,
    `--ui-accent:${uiAccent};`,
    `--ui-on-primary:${inkFor(uiPrimary)};`,
    `--ui-on-secondary:${inkFor(uiSecondary)};`,
    `--ui-on-accent:${inkFor(uiAccent)};`,
    `--ui-primary-text:${usableOn(uiPrimary)};`,
    `--ui-secondary-text:${usableOn(uiSecondary)};`,
    `--ui-accent-text:${usableOn(uiAccent)};`,
    '}'
  ].join('');
  res.set('Content-Type', 'text/css; charset=utf-8');
  // Per-visitor: a shared cache would hand one tenant's colours to another.
  res.set('Cache-Control', 'private, max-age=0, must-revalidate');
  res.send(css);
}

const router = express.Router();
router.get('/theme.css', theme);

module.exports = router;
module.exports.theme = theme;
module.exports.inkFor = inkFor;
module.exports.usableOn = usableOn;
module.exports.contrast = contrast;
module.exports.luminance = luminance;
module.exports.readableOnLight = readableOnLight;
