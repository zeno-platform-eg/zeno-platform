'use strict';
/**
 * A request assertion: who is signed in, proved without asking the database
 * again.
 *
 * A screen is rendered by this server, and it then calls its own /api/v1 to
 * read the data for that screen. Each of those calls arrives as a new HTTP
 * request, so each one resolves the session from the database again: the
 * session row and its user, the tenant, the membership. On a page that makes
 * four internal calls, that is the same four rows read four times, on a data
 * layer where every query holds the process until it returns.
 *
 * So the page that has already resolved the session signs the answer and hands
 * it to its own calls. The signature is an HMAC under the session secret, which
 * only this process holds, so an outside caller cannot mint one; it is bound to
 * the cookie it was minted for, so it cannot be replayed with another cookie;
 * and it expires in seconds, so it cannot outlive the request that made it.
 *
 * It says who is calling, never whether they may still call: the receiver reads
 * one row for that (src/routes/api.js, stillCurrent), so a revoked session, a
 * switched-off membership, a closed tenant or a user who is no longer active is
 * refused on the next request, exactly as it is on the database path.
 *
 * Anything that fails to verify — missing, tampered, expired, another cookie —
 * is ignored, and the API resolves the session from the database exactly as it
 * did before. The assertion only ever saves work; it never decides who someone
 * is on its own.
 */
const crypto = require('node:crypto');
const config = require('../config');
const security = require('./security');

const HEADER = 'x-zeno-assertion';
/** Long enough for a page's own calls, short enough to be worthless later. */
const LIFETIME_MS = 20_000;

function sign(body) {
  return crypto.createHmac('sha256', config.sessionSecret).update(body).digest('base64url');
}

/**
 * Sign the identity a page has already resolved. `identity` is the shape the
 * API would have built: { surface, session, user, tenant, membership, courier }.
 */
function mint(identity, cookieToken) {
  if (!identity || !identity.session || !cookieToken) return null;
  const payload = {
    s: identity.surface,
    sid: identity.session.id,
    csrf: identity.session.csrfToken || '',
    t: identity.tenant || null,
    m: identity.membership || null,
    u: identity.user || null,
    c: identity.courier || null,
    h: security.sha256(cookieToken),
    e: Date.now() + LIFETIME_MS
  };
  let body;
  try {
    body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  } catch (err) {
    return null;
  }
  return `${body}.${sign(body)}`;
}

/** The identity an assertion carries, or null when it does not hold. */
function verify(header, cookieToken) {
  if (!header || !cookieToken) return null;
  const dot = header.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = header.slice(0, dot);
  const signature = header.slice(dot + 1);
  const expected = sign(body);
  if (signature.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch (err) {
    return null;
  }
  if (!payload || typeof payload.e !== 'number' || payload.e < Date.now()) return null;
  if (payload.h !== security.sha256(cookieToken)) return null;
  if (!payload.sid || !payload.u) return null;
  return {
    surface: payload.s,
    session: { id: payload.sid, csrfToken: payload.csrf, tenantId: payload.t ? payload.t.id : null },
    user: payload.u,
    tenant: payload.t || null,
    membership: payload.m || null,
    courier: payload.c || null
  };
}

module.exports = { HEADER, LIFETIME_MS, mint, verify };
