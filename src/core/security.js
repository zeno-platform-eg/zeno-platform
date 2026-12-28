'use strict';
/**
 * Security primitives: password hashing (scrypt), tokens, CSRF, rate limiting
 * and hardening headers. No third-party crypto dependency.
 */
const crypto = require('node:crypto');
const config = require('../config');

const SCRYPT_N = 1 << 15; // 32768
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;

function scryptAsync(password, salt, keylen, opts) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, opts, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/** Hash a password with a per-password random salt. Format is self-describing. */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(password.normalize('NFKC'), salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 128 * SCRYPT_N * SCRYPT_R * 2
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/** Constant-time password verification. */
async function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const salt = Buffer.from(saltB64, 'base64');
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scryptAsync(password.normalize('NFKC'), salt, expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 256 * Number(n) * Number(r) * 2
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

function hmac(value, secret = config.sessionSecret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * Password policy. Returns an array of human-readable problems (empty = valid).
 */
function passwordProblems(password, { email = '', name = '', minLength = 10 } = {}) {
  const problems = [];
  const pw = String(password || '');
  if (pw.length < minLength) problems.push({ ar: `كلمة المرور لازم ${minLength} حرف على الأقل`, en: `Password must be at least ${minLength} characters` });
  if (!/[A-Za-z\u0600-\u06FF]/.test(pw)) problems.push({ ar: 'لازم تحتوي على حرف واحد على الأقل', en: 'Must contain at least one letter' });
  if (!/[0-9]/.test(pw)) problems.push({ ar: 'لازم تحتوي على رقم واحد على الأقل', en: 'Must contain at least one number' });
  const common = ['password', '12345678', '123456789', 'qwerty123', 'zeno1234', 'admin1234', 'password1'];
  if (common.some((c) => pw.toLowerCase().includes(c))) {
    problems.push({ ar: 'كلمة المرور شائعة جداً', en: 'Password is too common' });
  }
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length > 3 && pw.toLowerCase().includes(local)) {
    problems.push({ ar: 'كلمة المرور لا تحتوي على جزء من بريدك', en: 'Password must not contain your email name' });
  }
  if (name) {
    const first = String(name).trim().split(/\s+/)[0];
    if (first && first.length > 3 && pw.toLowerCase().includes(first.toLowerCase())) {
      problems.push({ ar: 'كلمة المرور لا تحتوي على اسمك', en: 'Password must not contain your name' });
    }
  }
  return problems;
}

/** Generate a strong random password (used by the founder setup script). */
function generatePassword(length = 20) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%^*-_+=';
  const bytes = crypto.randomBytes(length * 2);
  let out = '';
  for (let i = 0; out.length < length && i < bytes.length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

/** Simple in-memory sliding-window rate limiter (per process). */
class RateLimiter {
  constructor() {
    this.hits = new Map();
    this.timer = setInterval(() => this.sweep(), 60_000);
    if (this.timer.unref) this.timer.unref();
  }

  sweep() {
    const now = Date.now();
    for (const [key, entry] of this.hits) {
      entry.stamps = entry.stamps.filter((t) => now - t < entry.windowMs);
      if (entry.stamps.length === 0) this.hits.delete(key);
    }
  }

  /** Record a hit. Returns { allowed, retryAfterSeconds }. */
  hit(key, limit, windowMs) {
    const now = Date.now();
    let entry = this.hits.get(key);
    if (!entry) {
      entry = { stamps: [], windowMs };
      this.hits.set(key, entry);
    }
    entry.windowMs = windowMs;
    entry.stamps = entry.stamps.filter((t) => now - t < windowMs);
    if (entry.stamps.length >= limit) {
      const oldest = entry.stamps[0];
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000)) };
    }
    entry.stamps.push(now);
    return { allowed: true, remaining: limit - entry.stamps.length };
  }

  reset(key) {
    this.hits.delete(key);
  }
}

const limiter = new RateLimiter();

/** Hardening headers. CSP allows only same-origin assets. */
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
  );
  if (config.cookieSecure || req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  randomToken,
  randomId,
  sha256,
  hmac,
  safeEqual,
  passwordProblems,
  generatePassword,
  limiter,
  RateLimiter,
  securityHeaders
};
