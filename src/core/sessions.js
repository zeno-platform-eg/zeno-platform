'use strict';
/**
 * Server-side sessions.
 *
 * Two surfaces with two different cookies so a tenant user can never reuse a
 * workspace cookie on ZENO Control (or the reverse):
 *   control → ZENO Control (platform staff / Founder)
 *   app     → customer workspace
 * Only the SHA-256 of the cookie value is stored. The CSRF token lives on the
 * session row and is rotated at login.
 */
const db = require('../db');
const security = require('./security');
const config = require('../config');
const settings = require('../services/settings');

const COOKIE_NAMES = { control: 'zeno_ctl', app: 'zeno_app', courier: 'zeno_cour' };

function sessionHours() {
  const hours = Number(settings.get('security.session_hours', 12));
  return Number.isFinite(hours) && hours > 0 ? hours : 12;
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function cookieOptions(maxAgeSeconds) {
  const parts = ['Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeSeconds !== undefined) parts.push(`Max-Age=${maxAgeSeconds}`);
  if (config.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}

function createSession({ userId = null, courierId = null, surface, tenantId = null, req, hours = null, impersonatedBy = null }) {
  const token = security.randomToken(32);
  const csrf = security.randomToken(24);
  const now = new Date();
  const expires = new Date(now.getTime() + (hours || sessionHours()) * 3600 * 1000);
  const id = security.randomId('sess');
  db.run(
    `INSERT INTO sessions (id, user_id, courier_id, token_hash, surface, tenant_id, csrf_token, ip, user_agent, created_at, last_seen_at, expires_at, impersonated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      userId,
      courierId,
      security.sha256(token),
      surface,
      tenantId,
      csrf,
      req ? req.ip : null,
      req ? String(req.headers['user-agent'] || '').slice(0, 255) : null,
      now.toISOString(),
      now.toISOString(),
      expires.toISOString(),
      impersonatedBy
    ]
  );
  return { id, token, csrf, expiresAt: expires.toISOString() };
}

function setSessionCookie(res, surface, token, expiresAt) {
  const maxAge = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  res.append('Set-Cookie', `${COOKIE_NAMES[surface]}=${encodeURIComponent(token)}; ${cookieOptions(maxAge)}`);
}

function clearSessionCookie(res, surface) {
  res.append('Set-Cookie', `${COOKIE_NAMES[surface]}=; ${cookieOptions(0)}`);
}

/**
 * How long a Control session may live.
 *
 * A founder console is the one surface that can read every tenant, move money
 * and open a client's account, and it is opened from a phone in a pocket as
 * often as from a desk. So it is deliberately short-lived:
 *
 *   idle 30 minutes  - long enough to answer a message and come back to the
 *                      same screen, short enough that a phone left on a table
 *                      stops being a way in.
 *   absolute 12 hours - one working day, whatever he does. Even a session in
 *                      constant use dies before the next morning.
 *
 * Both are enforced here, on the server, on every request: an expired row is
 * revoked, so a copied cookie is worthless the moment either limit passes, not
 * only when the browser decides to drop it. The workspace surface is untouched.
 */
const CONTROL_IDLE_MINUTES = 30;
const CONTROL_ABSOLUTE_HOURS = 12;

/** True when a Control session has outlived its limits; the row is revoked. */
function expiredByAge(row) {
  if (!row || row.surface !== 'control') return false;
  const now = Date.now();
  const created = new Date(row.created_at).getTime();
  const lastSeen = new Date(row.last_seen_at || row.created_at).getTime();
  const pastAbsolute = Number.isFinite(created) && now - created > CONTROL_ABSOLUTE_HOURS * 3600_000;
  const pastIdle = Number.isFinite(lastSeen) && now - lastSeen > CONTROL_IDLE_MINUTES * 60_000;
  if (!pastAbsolute && !pastIdle) return false;
  try {
    db.run('UPDATE sessions SET revoked_at = ? WHERE id = ?', [new Date().toISOString(), row.id]);
  } catch (err) {
    // The refusal stands even if the row cannot be written.
  }
  return true;
}

/** Express middleware: attach req.session / req.user / req.courier for a surface. */
function load(surface) {
  return function sessionMiddleware(req, res, next) {
    req.surface = surface;
    req.session = null;
    req.user = null;
    req.courier = null;
    req.tenant = null;
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAMES[surface]];
    if (!token) return next();

    const row = db.get(
      `SELECT s.*, u.status AS user_status, u.full_name, u.email, u.is_platform, u.platform_role, u.locale, u.title
         FROM sessions s
         LEFT JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.surface = ?`,
      [security.sha256(token), surface]
    );
    if (!row) return next();
    if (row.revoked_at) return next();
    if (new Date(row.expires_at).getTime() < Date.now()) return next();
    if (expiredByAge(row)) return next();

    const nowIso = new Date().toISOString();
    if (Date.now() - new Date(row.last_seen_at).getTime() > 60_000) {
      db.run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', [nowIso, row.id]);
    }

    // A courier session carries a courier, never a platform user: the two
    // principals stay apart so one cookie can only ever be one of them.
    if (surface === 'courier') {
      // The courier row belongs to his merchant, so it is read through the
      // router with the session's own tenant id: his own project when he has
      // one, the shared database otherwise.
      const courier = row.courier_id
        ? db.get('SELECT id, name, phone, login_status FROM couriers WHERE id = ? AND tenant_id = ?', [row.courier_id, row.tenant_id])
        : null;
      row.courier_name = courier ? courier.name : null;
      row.courier_phone = courier ? courier.phone : null;
      row.courier_login_status = courier ? courier.login_status : null;
      if (!row.courier_id || row.courier_login_status !== 'active') return next();
      const tenant = row.tenant_id ? db.get('SELECT * FROM tenants WHERE id = ?', [row.tenant_id]) : null;
      if (!tenant || tenant.status === 'closed') return next();
      req.session = { id: row.id, csrfToken: row.csrf_token, tenantId: row.tenant_id, surface, courierId: row.courier_id };
      req.courier = { id: row.courier_id, name: row.courier_name, phone: row.courier_phone, tenantId: row.tenant_id };
      req.tenant = tenant;
      return next();
    }

    if (row.user_status !== 'active') return next();

    req.session = { id: row.id, csrfToken: row.csrf_token, tenantId: row.tenant_id, surface, impersonatedBy: row.impersonated_by || null };
    req.user = {
      id: row.user_id,
      fullName: row.full_name,
      email: row.email,
      locale: row.locale,
      isPlatform: !!row.is_platform,
      platformRole: row.platform_role,
      title: row.title
    };

    if (surface === 'app' && row.tenant_id) {
      const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [row.tenant_id]);
      if (tenant) {
        req.tenant = tenant;
        req.membership = db.get(
          'SELECT * FROM tenant_members WHERE tenant_id = ? AND user_id = ? AND status = ?',
          [tenant.id, row.user_id, 'active']
        );
        if (!req.membership) {
          // Membership was revoked: the session is no longer valid for this tenant.
          req.session = null;
          req.user = null;
          req.tenant = null;
        }
      }
    }
    return next();
  };
}

function destroySession(req, res, surface) {
  if (req.session && req.session.id) {
    db.run('UPDATE sessions SET revoked_at = ? WHERE id = ?', [new Date().toISOString(), req.session.id]);
  }
  clearSessionCookie(res, surface);
}

function revokeAllForUser(userId, surface = null) {
  const now = new Date().toISOString();
  if (surface) {
    db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND surface = ? AND revoked_at IS NULL', [now, userId, surface]);
  } else {
    db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now, userId]);
  }
}

/** CSRF check for state-changing requests (double submit against the session). */
function csrfProtection(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const expected = req.session && req.session.csrfToken;
  if (!expected) return res.status(403).send('CSRF session missing');
  const provided = req.body && req.body._csrf ? String(req.body._csrf) : String(req.headers['x-csrf-token'] || '');
  if (!security.safeEqual(provided, expected)) {
    return require('../views/error').send(res, 403, {
      titleAr: 'طلب غير صالح',
      titleEn: 'Invalid request',
      messageAr: 'رمز الحماية (CSRF) غير صحيح. أعد تحميل الصفحة وحاول تاني.',
      messageEn: 'The CSRF token is invalid. Reload the page and try again.',
      code: 'csrf'
    });
  }
  return next();
}

module.exports = {
  expiredByAge,
  CONTROL_IDLE_MINUTES,
  CONTROL_ABSOLUTE_HOURS,
  COOKIE_NAMES,
  createSession,
  setSessionCookie,
  clearSessionCookie,
  load,
  destroySession,
  revokeAllForUser,
  csrfProtection,
  parseCookies
};
