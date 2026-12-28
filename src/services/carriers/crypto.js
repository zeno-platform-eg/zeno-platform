'use strict';
/**
 * At-rest encryption for carrier API keys.
 *
 * A carrier key is a merchant's credential with his carrier: it is stored
 * encrypted with AES-256-GCM under a key derived from the deployment secret, and
 * it is never returned to a page, a log or an API response. Only the last four
 * characters are ever shown, and only so the merchant can recognise which key he
 * saved.
 */
const crypto = require('node:crypto');
const config = require('../../config');

const SALT = 'zeno.carrier.keys.v1';

function derivedKey() {
  return crypto.scryptSync(String(config.sessionSecret || 'zeno-dev-secret'), SALT, 32);
}

function encrypt(plain) {
  const value = String(plain || '');
  if (!value) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decrypt(cipherText) {
  const raw = String(cipherText || '');
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const data = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (_) {
    return null;
  }
}

/** The only thing a page may ever show about a stored key. */
function mask(cipherText) {
  const plain = decrypt(cipherText);
  if (!plain) return null;
  return plain.length <= 4 ? '••••' : `••••${plain.slice(-4)}`;
}

module.exports = { encrypt, decrypt, mask };
