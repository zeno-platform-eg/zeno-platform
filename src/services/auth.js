'use strict';
/**
 * Authentication: credential verification, lockout, session issue and revoke.
 * Two surfaces with separate cookies; a platform account cannot sign into the
 * tenant workspace without an explicit tenant membership.
 */
const db = require('../db');
const security = require('../core/security');
const sessions = require('../core/sessions');
const config = require('../config');

function findByEmail(email) {
  return db.get('SELECT * FROM users WHERE email_normalized = ?', [String(email || '').trim().toLowerCase()]);
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    status: row.status,
    isPlatform: !!row.is_platform,
    platformRole: row.platform_role,
    locale: row.locale,
    title: row.title
  };
}

/**
 * Attempt a login. Returns { ok: true, user, session } or
 * { ok: false, reason, message }.
 */
async function login({ email, password, surface, req, res }) {
  const normalized = String(email || '').trim().toLowerCase();
  const key = `login:${surface}:${req.ip}:${normalized}`;
  const windowMs = config.limits.loginWindowMinutes * 60 * 1000;
  const gate = security.limiter.guard(key, config.limits.loginAttemptsPerWindow, windowMs);
  if (!gate.allowed) {
    return {
      ok: false,
      reason: 'rate_limited',
      message: {
        ar: `محاولات دخول كتير. جرب تاني بعد ${Math.ceil(gate.retryAfterSeconds / 60)} دقيقة.`,
        en: `Too many sign-in attempts. Try again in ${Math.ceil(gate.retryAfterSeconds / 60)} minute(s).`
      }
    };
  }

  const user = findByEmail(normalized);
  const generic = {
    ar: 'البريد أو كلمة المرور غير صحيحة.',
    en: 'Incorrect email or password.'
  };

  if (!user || !user.password_hash) return { ok: false, reason: 'invalid_credentials', message: generic };
  if (user.status !== 'active') {
    return {
      ok: false,
      reason: 'inactive',
      message: { ar: 'الحساب مش نشط. تواصل مع الدعم.', en: 'This account is not active. Contact support.' }
    };
  }
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    return {
      ok: false,
      reason: 'locked',
      message: { ar: 'الحساب مقفول مؤقتاً بعد محاولات دخول خاطئة.', en: 'Account temporarily locked after failed sign-in attempts.' }
    };
  }

  const valid = await security.verifyPassword(String(password || ''), user.password_hash);
  if (!valid) {
    const failed = (user.failed_login_count || 0) + 1;
    const lock = failed >= 8 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
    db.run('UPDATE users SET failed_login_count = ?, locked_until = ?, updated_at = ? WHERE id = ?', [
      failed,
      lock,
      new Date().toISOString(),
      user.id
    ]);
    return { ok: false, reason: 'invalid_credentials', message: generic };
  }

  // Surface authorization.
  if (surface === 'control' && !user.is_platform) {
    return { ok: false, reason: 'wrong_surface', message: generic };
  }

  let tenantId = null;
  if (surface === 'app') {
    const membership = db.get(
      "SELECT * FROM tenant_members WHERE user_id = ? AND status = 'active' ORDER BY created_at LIMIT 1",
      [user.id]
    );
    if (!membership) {
      return {
        ok: false,
        reason: 'no_membership',
        message: { ar: 'مفيش حساب عملاء مرتبط بالبريد ده. سجّل طلب حساب جديد.', en: 'No workspace is linked to this email. Request an account.' }
      };
    }
    const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [membership.tenant_id]);
    if (!tenant || tenant.status === 'closed') {
      return { ok: false, reason: 'tenant_unavailable', message: generic };
    }
    tenantId = tenant.id;
  }

  const nowIso = new Date().toISOString();
  db.run(
    'UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?',
    [nowIso, nowIso, user.id]
  );
  security.limiter.reset(key);

  const session = sessions.createSession({ userId: user.id, surface, tenantId, req });
  sessions.setSessionCookie(res, surface, session.token, session.expiresAt);

  return { ok: true, user: publicUser(user), session };
}

function logout(req, res, surface) {
  sessions.destroySession(req, res, surface);
}

async function setPassword({ userId, password, minLength = 10 }) {  const hash = await security.hashPassword(password);
  db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [hash, new Date().toISOString(), userId]);
  return true;
}

module.exports = { login, logout, findByEmail, publicUser, setPassword, impersonate };

/**
 * Sign in as a tenant's owner, from Control.
 *
 * The session is an ordinary tenant session on the app surface, so every screen
 * and every permission behaves exactly as it does for the merchant — but it
 * carries who opened it, it lasts an hour instead of the usual working day, and
 * the workspace shows a bar saying whose account is open until it is closed.
 */
function impersonate({ tenantId, actor, req, res }) {
  const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [String(tenantId || '')]);
  if (!tenant) throw new Error('Tenant not found');
  if (tenant.status === 'closed') throw new Error('This tenant is closed');
  if (!tenant.owner_user_id) throw new Error('This tenant has no owner account');
  const owner = db.get("SELECT * FROM users WHERE id = ? AND status = 'active'", [tenant.owner_user_id]);
  if (!owner) throw new Error('The owner account is not active');

  const session = sessions.createSession({
    userId: owner.id,
    surface: 'app',
    tenantId: tenant.id,
    req,
    hours: 1,
    impersonatedBy: actor ? actor.id : null
  });
  sessions.setSessionCookie(res, 'app', session.token, session.expiresAt);
  return {
    tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
    owner: publicUser(owner),
    expiresAt: session.expiresAt
  };
}
