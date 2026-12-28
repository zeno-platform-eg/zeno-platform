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
const logoColor = require('../services/logoColor');
const path = require('node:path');

const HEX = /^#[0-9a-fA-F]{3,8}$/;
const DEFAULT = {
  primary: '#0F2A47',
  secondary: '#1B6BFF',
  accent: '#22D3EE'
};

function color(value, fallback) {
  return typeof value === 'string' && HEX.test(value.trim()) ? value.trim() : fallback;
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
  const shop = tenantId ? store.getSettings(tenantId) : null;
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
  const css = [
    ':root{',
    `--tb-primary:${color(brand.color_primary, DEFAULT.primary)};`,
    `--tb-secondary:${color(brand.color_secondary, DEFAULT.secondary)};`,
    `--tb-accent:${accent};`,
    `--tb-accent-source:${accentFromLogo ? 'logo' : 'settings'};`,
    `--shop-primary:${color(shopPrimary, DEFAULT.primary)};`,
    `--shop-accent:${color(shopAccent, DEFAULT.secondary)};`,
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
