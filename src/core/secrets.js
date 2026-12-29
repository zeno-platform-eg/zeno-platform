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

/**
 * Which secret encrypts the stored values.
 *
 * A dedicated key when the host sets one, otherwise the session secret. The
 * order matters and the fallback is deliberate: a value written before a
 * dedicated key existed was encrypted with the session secret, and it must keep
 * decrypting after one is set. Reading tries every candidate, writing always
 * uses the first.
 *
 * This exists because rotating SESSION_SECRET is an ordinary operation — it
 * signs every cookie — and it must not quietly make every tenant's database key
 * unreadable.
 */
function candidateSecrets() {
  const list = [];
  const dedicated = String(process.env.ZENO_SECRETS_KEY || '').trim();
  if (dedicated) list.push(dedicated);
  const session = String(config.sessionSecret || '').trim();
  if (session && !list.includes(session)) list.push(session);
  if (!list.length) list.push('zeno-dev-secret');
  return list;
}

function derivedKey(secret) {
  return crypto.scryptSync(String(secret), SALT, 32);
}

function encrypt(plain) {
  const value = String(plain || '');
  if (!value) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey(candidateSecrets()[0]), iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${body.toString('base64url')}`;
}

function decrypt(stored) {
  const parts = String(stored || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  for (const secret of candidateSecrets()) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey(secret), Buffer.from(parts[1], 'base64url'));
      decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
    } catch (err) {
      /* try the next candidate */
    }
  }
  return null;
}

/** True when a value is stored, without decrypting it. */
function isSet(stored) {
  return Boolean(stored) && String(stored).startsWith('v1.');
}

module.exports = { encrypt, decrypt, isSet };
