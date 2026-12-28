'use strict';
/** Request-scoped helpers: locale, flash messages, page sending, rate limits. */
const security = require('./security');
const config = require('../config');

const FLASH_COOKIE = 'zeno_flash';

function locale(req) {
  const q = String(req.query.lang || '').toLowerCase();
  if (q === 'en' || q === 'ar') return q;
  const cookies = require('./sessions').parseCookies(req.headers.cookie);
  if (cookies.zeno_lang === 'en' || cookies.zeno_lang === 'ar') return cookies.zeno_lang;
  return 'ar';
}

function localeMiddleware(req, res, next) {
  req.locale = locale(req);
  if (req.query.lang === 'ar' || req.query.lang === 'en') {
    res.append('Set-Cookie', `zeno_lang=${req.locale}; Path=/; Max-Age=31536000; SameSite=Lax`);
  }
  next();
}

function setFlash(res, payload) {
  const raw = Buffer.from(JSON.stringify(payload)).toString('base64url');
  res.append('Set-Cookie', `${FLASH_COOKIE}=${raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=180`);
}

function readFlash(req, res) {
  const cookies = require('./sessions').parseCookies(req.headers.cookie);
  const raw = cookies[FLASH_COOKIE];
  if (!raw) return null;
  res.append('Set-Cookie', `${FLASH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  try {
    return JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
}

/** Double-submit CSRF for unauthenticated public forms (no session yet). */
function publicCsrf(req, res) {
  const cookies = require('./sessions').parseCookies(req.headers.cookie);
  let token = cookies.zeno_pcsrf;
  if (!token || token.length < 20) {
    token = security.randomToken(24);
    res.append('Set-Cookie', `zeno_pcsrf=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200`);
  }
  return token;
}

function verifyPublicCsrf(req) {
  const cookies = require('./sessions').parseCookies(req.headers.cookie);
  const cookieToken = cookies.zeno_pcsrf;
  const bodyToken = req.body && req.body._csrf;
  if (!cookieToken || !bodyToken) return false;
  return security.safeEqual(String(bodyToken), String(cookieToken));
}

/** Rate limit a request by key; returns {allowed, retryAfterSeconds}. */
function limit(key, max, windowMs) {
  return security.limiter.hit(key, max, windowMs);
}

function tooMany(res, retryAfterSeconds) {
  res.setHeader('Retry-After', String(retryAfterSeconds));
  return res.status(429).type('html').send(
    require('../views/error').render(res, 429, {
      titleAr: 'محاولات كتير',
      titleEn: 'Too many attempts',
      messageAr: 'جرب تاني بعد شوية.',
      messageEn: 'Please try again in a moment.',
      locale: 'ar',
      req: res.req
    })
  );
}

function sendPage(res, status, html) {
  res.status(status).type('html').send(html);
}

function wantsJson(req) {
  return req.path.startsWith('/api/') || String(req.headers.accept || '').includes('application/json');
}

module.exports = {
  locale,
  localeMiddleware,
  setFlash,
  readFlash,
  publicCsrf,
  verifyPublicCsrf,
  limit,
  tooMany,
  sendPage,
  wantsJson,
  FLASH_COOKIE
};
