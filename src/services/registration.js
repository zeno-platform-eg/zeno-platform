'use strict';
/**
 * Public registration and the Founder review workflow (§4).
 *
 * A registration request is never a tenant. The tenant, its owner account, its
 * subscription and its branding are created in one transaction at the moment the
 * Founder approves. Passwords arrive already hashed and are never logged.
 */
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const audit = require('../core/audit');
const settings = require('./settings');
const plans = require('./plans');
const subscriptions = require('./subscriptions');
const notifications = require('./notifications');
const tokens = require('./tokens');
const config = require('../config');

function reference() {
  const year = new Date().getFullYear();
  const rand = security.randomToken(5).replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase();
  return `ZR-${year}-${rand}`;
}

function uniqueSlug(companyName) {
  let base = validate.slugify(companyName).slice(0, 40);
  // Arabic company names slugify to nothing useful: fall back to a short token.
  if (base === 'tenant') base = `tenant-${security.randomToken(3).replace(/[^a-z0-9]/gi, '').slice(0, 4).toLowerCase()}`;
  let candidate = base;
  let i = 1;
  while (db.get('SELECT 1 AS x FROM tenants WHERE slug = ?', [candidate])) {
    i += 1;
    candidate = `${base}-${i}`;
  }
  return candidate;
}

/** A slug the owner typed: same rules, but it is used as typed when free. */
function slugFrom(value) {
  const base = validate.slugify(String(value || '')).slice(0, 40);
  if (!base || base === 'tenant') return uniqueSlug(String(value || ''));
  let candidate = base;
  let i = 1;
  while (db.get('SELECT 1 AS x FROM tenants WHERE slug = ?', [candidate])) {
    i += 1;
    candidate = `${base}-${i}`;
  }
  return candidate;
}

function platformUserIds() {
  return db.all("SELECT id FROM users WHERE is_platform = 1 AND status = 'active'").map((r) => r.id);
}

/**
 * Create a registration request. Returns { ok, reference, requestId } or
 * { ok:false, errors }.
 */
async function submit(input, { req, locale = 'ar' } = {}) {
  const minLen = Number(settings.get('security.password_min_length', 10));
  const result = validate.validateRegistration(input, { minPasswordLength: minLen });
  const errors = { ...result.errors };

  if (result.data.password) {
    const pwProblems = security.passwordProblems(result.data.password, {
      email: result.data.email,
      name: result.data.fullName,
      minLength: minLen
    });
    if (pwProblems.length) errors.password = pwProblems[0];
  }

  if (result.data.emailNormalized) {
    const existingUser = db.get('SELECT id FROM users WHERE email_normalized = ?', [result.data.emailNormalized]);
    if (existingUser) errors.email = { ar: 'فيه حساب مسجل بالبريد ده بالفعل. سجّل الدخول.', en: 'An account already exists for this email. Sign in instead.' };
    const pending = db.get(
      "SELECT id FROM registration_requests WHERE email_normalized = ? AND status IN ('pending','info_requested')",
      [result.data.emailNormalized]
    );
    if (pending) errors.email = { ar: 'فيه طلب تسجيل قيد المراجعة بنفس البريد.', en: 'A registration request for this email is already under review.' };
  }

  if (Object.keys(errors).length) return { ok: false, errors, data: result.data };

  const passwordHash = await security.hashPassword(result.data.password);
  const id = security.randomId('reg');
  const ref = reference();
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO registration_requests (id, reference, full_name, company_name, email, email_normalized, phone, password_hash,
        business_activity, requested_system, country, city, business_description, terms_accepted_at, status, source_ip, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [
      id,
      ref,
      result.data.fullName,
      result.data.companyName,
      result.data.email,
      result.data.emailNormalized,
      result.data.phone,
      passwordHash,
      result.data.businessActivity,
      result.data.requestedSystem,
      result.data.country,
      result.data.city,
      result.data.businessDescription,
      now,
      req ? req.ip : null,
      now,
      now
    ]
  );

  audit.log(req, {
    action: 'registration.submitted',
    entityType: 'registration_request',
    entityId: id,
    meta: { reference: ref, system: result.data.requestedSystem, company: result.data.companyName }
  });

  notifications.notify({
    userId: null,
    tenantId: null,
    audience: 'platform',
    templateKey: 'registration.received',
    locale: 'ar',
    vars: { company: result.data.companyName }
  });
  for (const uid of platformUserIds()) {
    notifications.notify({
      userId: uid,
      audience: 'platform',
      templateKey: 'registration.received',
      locale: 'ar',
      vars: { company: result.data.companyName }
    });
  }

  // Founder decision (27 Dec): a trial activates automatically on registration so
  // the Founder is not a bottleneck. Manual review is for paid packages only.
  // `registration.auto_approve` still auto-approves everything when enabled.
  // Managed activation: nothing switches on by itself. A registration waits in
  // the review queue until a person decides. The auto-activate switch still
  // exists for the Founder to turn on deliberately, but it is off unless he
  // turns it on.
  // Owner decision (28 Dec): a signup never approves itself. Every request
  // waits in the review queue until the Founder approves it with the store
  // name, the logo, the slug and the tenant's credentials.
  return { ok: true, reference: ref, requestId: id, autoApproved: false };
}

function list({ status = 'all', q = '', from = '', to = '', system = '', page = 1, perPage = 20 } = {}) {
  const params = [];
  let where = 'WHERE 1=1';
  if (status && status !== 'all') {
    where += ' AND status = ?';
    params.push(status);
  }
  if (system) {
    where += ' AND requested_system = ?';
    params.push(system);
  }
  if (from) {
    where += ' AND created_at >= ?';
    params.push(`${from}T00:00:00.000Z`);
  }
  if (to) {
    where += ' AND created_at <= ?';
    params.push(`${to}T23:59:59.999Z`);
  }
  if (q) {
    where += ' AND (company_name LIKE ? OR full_name LIKE ? OR email LIKE ? OR reference LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const total = db.get(`SELECT count(*) AS c FROM registration_requests ${where}`, params).c;
  const rows = db.all(
    `SELECT * FROM registration_requests ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );
  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

function get(id) {
  return db.get(
    `SELECT r.*, t.slug AS tenant_slug, t.status AS tenant_status
       FROM registration_requests r LEFT JOIN tenants t ON t.id = r.tenant_id
      WHERE r.id = ?`,
    [id]
  );
}

function statusCounts() {
  const rows = db.all('SELECT status, count(*) AS c FROM registration_requests GROUP BY status');
  const out = { pending: 0, info_requested: 0, approved: 0, rejected: 0 };
  for (const row of rows) out[row.status] = row.c;
  return out;
}

function defaultBranding(tenantName) {
  return {
    displayName: tenantName,
    colorPrimary: '#0F2A47',
    colorSecondary: '#2563EB',
    colorAccent: '#3B82F6'
  };
}

/**
 * Approve a request and create the tenant.
 * options: { planCode, trial: { mode: 'default'|'none'|'custom', days }, note }
 */
async function approve({ requestId, actor = null, req = null, options = {} }) {
  const request = get(requestId);
  if (!request) throw new Error('Registration request not found');
  if (!['pending', 'info_requested'].includes(request.status)) throw new Error('Request is not awaiting review');

  const plan =
    (options.planCode ? plans.getByCode(options.planCode) : null) ||
    plans.defaultPlanForSystem(request.requested_system);
  if (!plan) throw new Error('No plan available for the requested system');

  const billing = require('./billing');
  const trialSetting = options.trial || {};
  const trialEnabled = settings.get('trial.enabled', true);
  let mode = trialSetting.mode || (trialEnabled ? 'default' : 'none');
  if (mode === 'default' && !trialEnabled) mode = 'none';
  const trialDays = mode === 'custom' ? Number(trialSetting.days || 0) : Number(settings.get('trial.default_days', 7));
  if (mode === 'custom' && (!trialDays || trialDays <= 0)) throw new Error('Trial length must be a positive number of days');
  if (!['default', 'none', 'custom', 'active'].includes(mode)) throw new Error('Invalid trial mode');

  // Trial-abuse prevention: one trial per phone number and per email domain.
  let trialBlocked = null;
  if (mode !== 'none' && mode !== 'active') {
    const usage = billing.trialUsed({ phone: request.phone, email: request.email });
    if (usage.used) {
      if (actor) {
        // Founder override: allowed, but recorded as an override.
        trialBlocked = { overridden: true, reason: usage.reason };
      } else {
        mode = 'none';
        trialBlocked = { blocked: true, reason: usage.reason };
      }
    }
  }

  const now = new Date().toISOString();
  const tenantId = security.randomId('tnt');
  const userId = security.randomId('usr');
  const tenantName = String(options.name || '').trim() || request.company_name;
  const slug = options.slug ? slugFrom(options.slug) : uniqueSlug(tenantName);
  const loginEmail = String(options.username || request.email || '').trim().toLowerCase();
  if (!validate.isEmail(loginEmail)) throw new Error('The tenant username must be an email address');
  const loginHash = options.password ? await security.hashPassword(String(options.password)) : request.password_hash;

  const existingUser = db.get('SELECT * FROM users WHERE email_normalized = ?', [loginEmail]);
  if (existingUser) throw new Error('A user with this email already exists');

  db.tx(() => {
    db.run(
      `INSERT INTO users (id, email, email_normalized, phone, full_name, password_hash, status, is_platform, locale, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 'ar', ?, ?)`,
      [userId, loginEmail, loginEmail, request.phone, request.full_name, loginHash, now, now]
    );
    db.run(
      `INSERT INTO tenants (id, slug, name, status, business_activity, business_description, country, city, owner_user_id, access_url, created_at, activated_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        slug,
        tenantName,
        request.business_activity,
        request.business_description,
        request.country,
        request.city,
        userId,
        `${config.publicBaseUrl}/${slug}/app`,
        now,
        now,
        now
      ]
    );
    db.run(
      `INSERT INTO tenant_members (id, tenant_id, user_id, role_key, status, created_at, updated_at)
       VALUES (?, ?, ?, 'owner', 'active', ?, ?)`,
      [security.randomId('mem'), tenantId, userId, now, now]
    );
    const branding = defaultBranding(tenantName);
    db.run(
      `INSERT INTO tenant_branding (tenant_id, display_name, logo_url, color_primary, color_secondary, color_accent, contact_email, contact_phone, address, updated_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        branding.displayName,
        branding.colorPrimary,
        branding.colorSecondary,
        branding.colorAccent,
        request.email,
        validate.displayPhone(request.phone),
        request.city,
        now
      ]
    );
    subscriptions.createForTenant({
      tenantId,
      plan,
      mode: mode === 'none' ? 'none' : mode === 'active' ? 'active' : 'trial',
      trialDays,
      actorId: actor ? actor.id : null
    });
    if (mode !== 'none' && mode !== 'active') {
      billing.recordTrialClaim({ tenantId, phone: request.phone, email: request.email, source: trialBlocked ? 'founder_override' : 'registration' });
    }
    db.run(
      `UPDATE registration_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ?, tenant_id = ?, review_note = ?, updated_at = ? WHERE id = ?`,
      [actor ? actor.id : null, now, tenantId, options.note || null, now, requestId]
    );
  });

  const setup = tokens.create(userId, 'account_setup', { ttlHours: 72, createdBy: actor ? actor.id : null });
  const setupUrl = `${config.publicBaseUrl}/set-password?token=${setup.token}`;

  notifications.notify({
    userId,
    tenantId,
    templateKey: 'registration.approved',
    locale: 'ar',
    vars: { company: request.company_name },
    email: true
  });
  if (mode === 'trial') {
    notifications.notify({
      userId,
      tenantId,
      templateKey: 'trial.started',
      locale: 'ar',
      vars: {
        days: trialDays,
        plan: plan.name_ar,
        ends: new Date(Date.now() + trialDays * 86400_000).toISOString().slice(0, 10)
      },
      email: true
    });
  }
  notifications.notify({
    userId,
    tenantId,
    templateKey: 'tenant.activated',
    locale: 'ar',
    vars: { company: request.company_name, url: `${config.publicBaseUrl}/${slug}/app` },
    email: true
  });

  if (trialBlocked && trialBlocked.blocked) {
    notifications.notify({ userId, tenantId, templateKey: 'trial.blocked', locale: 'ar', vars: {}, email: true });
    audit.log(req, {
      action: 'trial.blocked_reuse',
      entityType: 'registration_request',
      entityId: requestId,
      tenantId,
      outcome: 'denied',
      meta: { reason: trialBlocked.reason }
    });
  }

  audit.log(req, {
    action: 'registration.approved',
    entityType: 'registration_request',
    entityId: requestId,
    tenantId,
    meta: { tenantId, userId, plan: plan.code, trial: mode === 'trial' ? trialDays : mode, trialOverride: trialBlocked && trialBlocked.overridden }
  });

  // The plan decides which systems the tenant holds. Without this the menu has
  // nothing to open and every module screen refuses him, so it is written at the
  // moment the account is created, not later.
  const modulesService = require('./modules');
  for (const module of modulesService.modulesForSystem(plan.system)) {
    modulesService.setModule(tenantId, module, 'active', plan.code);
  }
  return { tenantId, userId, slug, setupUrl, accessUrl: `${config.publicBaseUrl}/${slug}/app`, credentials: { username: loginEmail, password: options.password ? String(options.password) : null }, plan: plan.code, trial: mode === 'trial' ? trialDays : null, trialBlocked: trialBlocked ? trialBlocked.reason : null };
}

function reject({ requestId, actor, req, note }) {
  const request = get(requestId);
  if (!request) throw new Error('Registration request not found');
  if (!['pending', 'info_requested'].includes(request.status)) throw new Error('Request is not awaiting review');
  const now = new Date().toISOString();
  db.run(
    "UPDATE registration_requests SET status = 'rejected', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?",
    [note || null, actor.id, now, now, requestId]
  );
  audit.log(req, { action: 'registration.rejected', entityType: 'registration_request', entityId: requestId, meta: { note } });
  return true;
}

function requestInfo({ requestId, actor, req, note }) {
  const request = get(requestId);
  if (!request) throw new Error('Registration request not found');
  if (!['pending', 'info_requested'].includes(request.status)) throw new Error('Request is not awaiting review');
  const now = new Date().toISOString();
  db.run(
    "UPDATE registration_requests SET status = 'info_requested', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?",
    [note || null, actor.id, now, now, requestId]
  );
  audit.log(req, { action: 'registration.info_requested', entityType: 'registration_request', entityId: requestId, meta: { note } });
  return true;
}

module.exports = { submit, list, get, approve, reject, requestInfo, statusCounts, uniqueSlug };
