'use strict';
/**
 * The appearance a person chose, kept on their account.
 *
 * The browser remembers it too (local storage and a cookie), so a signed-out
 * visitor keeps their choice; this is what makes the choice follow the person to
 * another device.
 */
const db = require('../db');

const THEMES = ['blue', 'green'];
const MODES = ['dark', 'light'];
const LEVELS = ['light', 'balanced', 'immersive'];
const DEFAULT = { theme: 'blue', mode: 'dark', performance: 'balanced' };

function get(userId) {
  if (!userId) return { ...DEFAULT, stored: false };
  const row = db.get('SELECT * FROM user_appearance WHERE user_id = ?', [userId]);
  if (!row) return { ...DEFAULT, stored: false };
  return { theme: row.theme, mode: row.mode, performance: row.performance, stored: true, updated_at: row.updated_at };
}

function save(userId, patch) {
  if (!userId) throw new Error('appearance belongs to a signed-in person');
  const current = get(userId);
  const next = {
    theme: THEMES.includes(patch && patch.theme) ? patch.theme : current.theme,
    mode: MODES.includes(patch && patch.mode) ? patch.mode : current.mode,
    performance: LEVELS.includes(patch && patch.performance) ? patch.performance : current.performance
  };
  db.run(
    `INSERT INTO user_appearance (user_id, theme, mode, performance, updated_at) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET theme = excluded.theme, mode = excluded.mode, performance = excluded.performance, updated_at = excluded.updated_at`,
    [userId, next.theme, next.mode, next.performance, new Date().toISOString()]
  );
  return { ...next, stored: true };
}

module.exports = { THEMES, MODES, LEVELS, DEFAULT, get, save };
