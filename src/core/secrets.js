'use strict';
/**
 * Encrypting the values ZENO must keep but must never show.
 *
 * A tenant's Supabase service key, his Postgres connection string and the
 * platform's own Supabase OAuth tokens are stored through here. The key is
 * derived from SESSION_SECRET, so a database dump on its own does not hand
 * anyone a working credential, and nothing here is ever returned to a page.
 *
 * Format: v1.<iv>.<tag>.<body>, AES-256-GCM, base64url. The derivation and the
 * format are the ones the first tenant-database work wrote, on purpose: values
 * stored before this file existed still decrypt.
 */
const crypto = require('node:crypto');
const config = require('../config');

const SALT = 'zeno.tenant.db.v1';

function derivedKey() {
  return crypto.scryptSync(String(config.sessionSecret || 'zeno-dev-secret'), SALT, 32);
}

function encrypt(plain) {
  const value = String(plain || '');
  if (!value) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey(), iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${body.toString('base64url')}`;
}

function decrypt(stored) {
  const parts = String(stored || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey(), Buffer.from(parts[1], 'base64url'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
  } catch (err) {
    return null;
  }
}

/** True when a value is stored, without decrypting it. */
function isSet(stored) {
  return Boolean(stored) && String(stored).startsWith('v1.');
}

module.exports = { encrypt, decrypt, isSet };
