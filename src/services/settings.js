'use strict';
/**
 * Platform settings store. Every operational rule the Founder can change lives
 * here (trial policy, auto-approval, session lifetime, brand tokens). Values are
 * JSON-encoded so numbers, booleans and arrays round-trip correctly.
 */
const db = require('../db');

function decode(raw, fallback) {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return raw;
  }
}

function get(key, fallback = null) {
  const row = db.get('SELECT value FROM platform_settings WHERE key = ?', [key]);
  return row ? decode(row.value, fallback) : fallback;
}

function set(key, value, actorId = null) {
  const now = new Date().toISOString();
  const raw = JSON.stringify(value);
  db.run(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [key, raw, now, actorId]
  );
  return value;
}

function setMany(pairs, actorId = null) {
  db.tx(() => {
    for (const [key, value] of Object.entries(pairs)) set(key, value, actorId);
  });
}

function all() {
  const rows = db.all('SELECT key, value FROM platform_settings ORDER BY key');
  const out = {};
  for (const row of rows) out[row.key] = decode(row.value, null);
  return out;
}

/** Brand tokens used by the public site and ZENO Control only. */
function brand() {
  return {
    name: get('brand.name', 'ZENO'),
    nameAr: get('brand.name_ar', 'زينو للبرمجة'),
    tagline: get('brand.tagline', 'POWER YOUR BUSINESS.'),
    logoUrl: get('brand.logo_url', '/brand/zeno-mark.png'),
    navy: get('brand.color_navy', '#061426'),
    electric: get('brand.color_electric', '#1B6BFF'),
    cyan: get('brand.color_cyan', '#22D3EE'),
    supportEmail: get('brand.support_email', '')
  };
}

module.exports = { get, set, setMany, all, brand };
