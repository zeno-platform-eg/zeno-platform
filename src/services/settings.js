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

/**
 * The table is small, it changes only when the Founder saves a setting, and a
 * page asks for eight brand keys before it draws anything. So it is read once
 * and kept for a few seconds, and a save in this process drops it immediately.
 *
 * The window is deliberately short: another process (or a hand-written UPDATE)
 * is seen within it, and nothing here decides who someone is — it holds the
 * rules the platform runs by, which are read again on the next request anyway.
 */
const CACHE_MS = 5000;
let cache = null;
let cacheAt = 0;

function table() {
  const now = Date.now();
  if (cache && now - cacheAt < CACHE_MS) return cache;
  const rows = db.all('SELECT key, value FROM platform_settings');
  const map = new Map();
  for (const row of rows) map.set(row.key, row.value);
  cache = map;
  cacheAt = now;
  return map;
}

function forget() {
  cache = null;
  cacheAt = 0;
}

/**
 * Two keys decide an outcome on a request that may land on another process:
 * whether a registration is approved on its own, and how long a password must
 * be. Neither is read on a page render, so caching them buys nothing, and a
 * five second window on either is a hole worth closing rather than a saving
 * worth keeping. They are read straight through, every time.
 */
const UNCACHED = new Set(['registration.auto_approve', 'security.password_min_length']);

function get(key, fallback = null) {
  if (UNCACHED.has(key)) {
    const row = db.get('SELECT value FROM platform_settings WHERE key = ?', [key]);
    return row ? decode(row.value, fallback) : fallback;
  }
  const rows = table();
  if (!rows.has(key)) return fallback;
  return decode(rows.get(key), fallback);
}

function set(key, value, actorId = null) {
  const now = new Date().toISOString();
  const raw = JSON.stringify(value);
  db.run(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [key, raw, now, actorId]
  );
  forget();
  return value;
}

function setMany(pairs, actorId = null) {
  db.tx(() => {
    for (const [key, value] of Object.entries(pairs)) set(key, value, actorId);
  });
}

function all() {
  const rows = table();
  const out = {};
  for (const key of [...rows.keys()].sort()) out[key] = decode(rows.get(key), null);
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

module.exports = { get, set, setMany, all, brand, forget };
