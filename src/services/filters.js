'use strict';
/**
 * Saved named filters. A user saves the current filter state of a list and can
 * return to it later. Filters are private to their owner and scoped to the
 * resource they belong to.
 */
const db = require('../db');
const security = require('../core/security');

const ALLOWED_KEYS = new Set(['q', 'status', 'system', 'plan', 'from', 'to', 'action', 'actor', 'warehouse', 'branch']);

function clean(query) {
  const out = {};
  if (!query || typeof query !== 'object') return out;
  for (const [key, value] of Object.entries(query)) {
    if (!ALLOWED_KEYS.has(key)) continue;
    if (value === undefined || value === null) continue;
    const str = String(value).trim();
    if (!str) continue;
    if (key === 'from' || key === 'to') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) continue;
    }
    out[key] = str.slice(0, 120);
  }
  return out;
}

function list({ userId, resource }) {
  return db
    .all('SELECT * FROM saved_filters WHERE user_id = ? AND resource = ? ORDER BY created_at DESC', [userId, resource])
    .map((row) => ({ ...row, query: JSON.parse(row.query_json) }));
}

function save({ userId, surface, resource, name, query }) {
  const cleanName = String(name || '').trim().slice(0, 60);
  if (cleanName.length < 2) throw new Error('Filter name is too short');
  const payload = clean(query);
  if (Object.keys(payload).length === 0) throw new Error('The filter is empty');
  const existing = db.get('SELECT * FROM saved_filters WHERE user_id = ? AND resource = ? AND name = ?', [
    userId,
    resource,
    cleanName
  ]);
  if (existing) {
    db.run('UPDATE saved_filters SET query_json = ?, created_at = ? WHERE id = ?', [
      JSON.stringify(payload),
      new Date().toISOString(),
      existing.id
    ]);
    return { ...existing, query: payload };
  }
  const id = security.randomId('flt');
  db.run('INSERT INTO saved_filters (id, user_id, surface, resource, name, query_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    id,
    userId,
    surface,
    resource,
    cleanName,
    JSON.stringify(payload),
    new Date().toISOString()
  ]);
  return { id, user_id: userId, surface, resource, name: cleanName, query: payload };
}

function remove({ id, userId }) {
  const row = db.get('SELECT * FROM saved_filters WHERE id = ? AND user_id = ?', [id, userId]);
  if (!row) return false;
  db.run('DELETE FROM saved_filters WHERE id = ? AND user_id = ?', [id, userId]);
  return true;
}

module.exports = { list, save, remove, clean, ALLOWED_KEYS };
