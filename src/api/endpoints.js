'use strict';
/**
 * The single application API (§18).
 *
 * Every endpoint is declared here with its authentication level, permission,
 * request shape and summary. The router and the OpenAPI document are both
 * generated from this table, so the documentation cannot drift from the code.
 *
 * Page routes do not import this module's services: they call these endpoints
 * over loopback (src/core/internalApi.js) with the caller's session.
 */
const db = require('../db');
const config = require('../config');
const security = require('../core/security');
const sessions = require('../core/sessions');
const rbac = require('../core/rbac');
const audit = require('../core/audit');
const validate = require('../core/validate');
const settings = require('../services/settings');
const plansService = require('../services/plans');
const registration = require('../services/registration');
const tenantsService = require('../services/tenants');
const controlMoney = require('../services/controlMoney');
const tenantDb = require('../services/tenantDb');
const supabaseConnect = require('../services/supabaseConnect');
const subscriptions = require('../services/subscriptions');
const notifications = require('../services/notifications');
const tokens = require('../services/tokens');
const auth = require('../services/auth');
const filters = require('../services/filters');
const billing = require('../services/billing');
const store = require('../services/store');

class ApiError extends Error {
  constructor(status, code, message, messageAr, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.messageAr = messageAr || message;
    this.extra = extra;
  }
}

const endpoints = [];

function def(config) {
  endpoints.push(config);
  return config;
}

// ── Health and public ──────────────────────────────────────────────────────
def({
  method: 'GET',
  path: '/health',
  tags: ['system'],
  summary: 'Service health and applied migration count',
  auth: 'public',
  handler: () => {
    let migrations = 0;
    try {
      migrations = db.get('SELECT count(*) AS c FROM schema_migrations').c;
    } catch (_) {
      throw new ApiError(503, 'database_unavailable', 'Database unavailable', 'قاعدة البيانات غير متاحة');
    }
    return { status: 200, body: { status: 'ok', version: 'v1', migrations, time: new Date().toISOString() } };
  }
});

def({
  method: 'GET',
  path: '/public/brand',
  tags: ['public'],
  summary: 'Platform brand tokens and the public founder identity',
  auth: 'public',
  handler: () => {
    const brand = settings.brand();
    return {
      status: 200,
      body: {
        brand,
        founder: {
          name: config.brand.founderName,
          title: config.brand.founderTitle,
          title_ar: config.brand.founderTitleAr,
          phone: config.brand.founderPhone
        }
      }
    };
  }
});

def({
  method: 'GET',
  path: '/plans',
  tags: ['public', 'plans'],
  summary: 'Plan catalogue with entitlements and included plans',
  auth: 'public',
  query: ['all'],
  handler: (ctx) => {
    const includeHidden = ctx.query.all === '1' || ctx.query.all === 'true';
    return { status: 200, body: { plans: plansService.list({ activeOnly: !includeHidden }) } };
  }
});

def({
  method: 'GET',
  path: '/plans/catalog',
  tags: ['plans'],
  summary: 'Feature catalogue (every configurable limit)',
  auth: 'platform',
  permission: 'control.plans.view',
  handler: () => ({ status: 200, body: { features: plansService.featureCatalog() } })
});

def({
  method: 'GET',
  path: '/plans/:code',
  tags: ['plans'],
  summary: 'One plan with its feature limits',
  auth: 'platform',
  permission: 'control.plans.view',
  handler: (ctx) => {
    const plan = plansService.getByCode(ctx.params.code);
    if (!plan) throw new ApiError(404, 'not_found', 'Plan not found', 'الباقة مش موجودة');
    return { status: 200, body: { plan, features: plansService.featuresFor(plan.id) } };
  }
});

def({
  method: 'POST',
  path: '/plans/:id',
  tags: ['plans'],
  summary: 'Update plan prices (audited; existing subscriptions keep their recorded price)',
  auth: 'platform',
  permission: 'control.plans.manage',
  csrf: true,
  idempotent: true,
  body: { price_monthly: 'number', price_annual: 'number', name_ar: 'string', name_en: 'string', is_active: 'boolean' },
  handler: (ctx) => {
    const result = plansService.updatePlan({
      planId: ctx.params.id,
      priceMonthly: ctx.body.price_monthly,
      priceAnnual: ctx.body.price_annual,
      nameAr: ctx.body.name_ar,
      nameEn: ctx.body.name_en,
      isActive: ctx.body.is_active,
      actorId: ctx.user.id
    });
    audit.log(ctx.req, {
      action: 'plan.price_updated',
      entityType: 'plan',
      entityId: ctx.params.id,
      meta: {
        before: result.before,
        after: { price_monthly: result.after.price_monthly, price_annual: result.after.price_annual }
      }
    });
    return { status: 200, body: { plan: result.after } };
  }
});

def({
  method: 'POST',
  path: '/plans/:code/features',
  tags: ['plans'],
  summary: 'Set one entitlement (enabled flag and limit) for a plan',
  auth: 'platform',
  permission: 'control.plans.manage',
  csrf: true,
  idempotent: true,
  body: { feature_key: 'string', enabled: 'boolean', limit_value: 'string' },
  handler: (ctx) => {
    const plan = plansService.getByCode(ctx.params.code);
    if (!plan) throw new ApiError(404, 'not_found', 'Plan not found', 'الباقة مش موجودة');
    plansService.setFeature({
      planId: plan.id,
      featureKey: String(ctx.body.feature_key || ''),
      enabled: ctx.body.enabled === true || ctx.body.enabled === 'on' || ctx.body.enabled === 'true',
      limitValue: ctx.body.limit_value,
      actorId: ctx.user.id
    });
    audit.log(ctx.req, {
      action: 'plan.feature_updated',
      entityType: 'plan',
      entityId: plan.id,
      meta: { feature: ctx.body.feature_key, enabled: ctx.body.enabled, limit: ctx.body.limit_value || null }
    });
    return { status: 200, body: { features: plansService.featuresFor(plan.id) } };
  }
});

// ── Authentication ─────────────────────────────────────────────────────────
def({
  method: 'POST',
  path: '/auth/login',
  tags: ['auth'],
  summary: 'Sign in; returns the user and sets the session cookie',
  auth: 'public',
  body: { email: 'string', password: 'string', surface: 'app | control', role: 'string', tenantSlug: 'string', system: 'string' },
  handler: async (ctx) => {
    const surface = ctx.body.surface === 'control' ? 'control' : 'app';
    const result = await auth.login({
      email: ctx.body.email,
      password: ctx.body.password,
      surface,
      req: ctx.req,
      res: ctx.res
    });
    if (!result.ok) {
      audit.log(ctx.req, {
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: String(ctx.body.email || '').slice(0, 120),
        outcome: 'failed',
        meta: { reason: result.reason, surface }
      });
      throw new ApiError(result.reason === 'rate_limited' ? 429 : 401, result.reason, result.message.en, result.message.ar);
    }
    // The door picked on the card is part of the credential check. A refusal
    // takes the session back down with it: nothing stays half open.
    const gate = require('../services/doors').check({
      db,
      surface,
      system: String(ctx.body.system || ''),
      door: String(ctx.body.role || ''),
      user: result.user,
      tenantSlug: String(ctx.body.tenantSlug || '')
    });
    if (!gate.ok) {
      try {
        require('../core/sessions').destroySession(ctx.req, ctx.res, surface);
      } catch (err) {
        // the refusal stands either way
      }
      audit.log(ctx.req, {
        action: 'auth.door_refused',
        entityType: 'user',
        entityId: result.user.id,
        outcome: 'denied',
        meta: { door: String(ctx.body.role || ''), surface, code: gate.code }
      });
      throw new ApiError(gate.status, gate.code, gate.messageEn, gate.messageAr);
    }
    audit.log(ctx.req, { action: 'auth.login', entityType: 'user', entityId: result.user.id, meta: { surface } });
    return { status: 200, body: { user: result.user, surface, csrf_token: result.session.csrf } };
  }
});

def({
  method: 'POST',
  path: '/auth/logout',
  tags: ['auth'],
  summary: 'Revoke the current session',
  auth: 'session',
  csrf: true,
  handler: (ctx) => {
    db.run('UPDATE sessions SET revoked_at = ? WHERE id = ?', [new Date().toISOString(), ctx.session.id]);
    audit.log(ctx.req, { action: 'auth.logout', entityType: 'user', entityId: ctx.user.id });
    return { status: 200, body: { ok: true }, clearSession: ctx.surface };
  }
});

def({
  method: 'GET',
  path: '/auth/me',
  tags: ['auth'],
  summary: 'Current user, role, effective permissions, tenant and CSRF token',
  auth: 'session',
  handler: (ctx) => {
    const permissions = [...rbac.effectivePermissions(ctx.req)];
    return {
      status: 200,
      body: {
        user: ctx.user,
        surface: ctx.surface,
        role: ctx.surface === 'control' ? ctx.user.platformRole : ctx.membership.role_key,
        permissions,
        tenant: ctx.tenant
          ? {
              id: ctx.tenant.id,
              name: ctx.tenant.name,
              slug: ctx.tenant.slug,
              status: ctx.tenant.status,
              branding: tenantsService.branding(ctx.tenant.id)
            }
          : null,
        csrf_token: ctx.session.csrfToken
      }
    };
  }
});

def({
  method: 'GET',
  path: '/auth/setup-token',
  tags: ['auth'],
  summary: 'Check an account setup token (public, single use)',
  auth: 'public',
  query: ['token'],
  handler: (ctx) => {
    const record = tokens.resolve(String(ctx.query.token || ''), 'account_setup');
    if (!record) throw new ApiError(400, 'invalid_token', 'Invalid or expired setup link', 'رابط التفعيل منتهي أو غير صالح');
    return { status: 200, body: { valid: true, email: record.email } };
  }
});

def({
  method: 'POST',
  path: '/auth/setup-password',
  tags: ['auth'],
  summary: 'Set the password for an account using a setup token (public)',
  auth: 'public',
  body: { token: 'string', password: 'string', password_confirm: 'string' },
  handler: async (ctx) => {
    const gate = security.limiter.guard(`setup-password:${ctx.req.ip}`, 10, 3600_000);
    if (!gate.allowed) throw new ApiError(429, 'rate_limited', 'Too many attempts', 'محاولات كتير');
    const record = tokens.resolve(String(ctx.body.token || ''), 'account_setup');
    if (!record) throw new ApiError(400, 'invalid_token', 'Invalid or expired setup link', 'رابط التفعيل منتهي أو غير صالح');
    const minLen = Number(settings.get('security.password_min_length', 10));
    const password = String(ctx.body.password || '');
    const problems = security.passwordProblems(password, { email: record.email, name: record.full_name, minLength: minLen });
    if (password !== String(ctx.body.password_confirm || '')) {
      problems.unshift({ ar: 'كلمتا المرور غير متطابقتين', en: 'Passwords do not match' });
    }
    if (problems.length) throw new ApiError(422, 'weak_password', problems[0].en, problems[0].ar);
    await auth.setPassword({ userId: record.user_id, password, minLength: minLen });
    tokens.consume(String(ctx.body.token || ''), 'account_setup');
    db.run("UPDATE users SET status = 'active', updated_at = ? WHERE id = ? AND status = 'pending'", [
      new Date().toISOString(),
      record.user_id
    ]);
    audit.log(ctx.req, { action: 'account.password_set', entityType: 'user', entityId: record.user_id });
    return { status: 200, body: { ok: true } };
  }
});

// ── Registration ───────────────────────────────────────────────────────────
def({
  method: 'POST',
  path: '/registrations',
  tags: ['registration'],
  summary: 'Submit a registration request (public, rate limited)',
  auth: 'public',
  body: {
    full_name: 'string',
    company_name: 'string',
    email: 'string',
    phone: 'string',
    password: 'string',
    password_confirm: 'string',
    business_activity: 'string',
    requested_system: 'store | seller | ship | business | business_pro | enterprise',
    country: 'string',
    city: 'string',
    business_description: 'string',
    terms: 'boolean'
  },
  handler: async (ctx) => {
    // Two keys, because one address is not one person: the email identifies the
    // person and gets the low ceiling, the IP identifies a flood and gets a high
    // one. Either refusal stops the request.
    const ipGate = security.limiter.guard(
      `register-ip:${ctx.req.ip}`,
      config.limits.registrationPerIpPerHour,
      3600_000
    );
    if (!ipGate.allowed) throw new ApiError(429, 'rate_limited', 'Too many requests', 'محاولات كتير');
    const email = String((ctx.body && ctx.body.email) || '').trim().toLowerCase();
    if (email) {
      const emailGate = security.limiter.guard(
        `register-email:${email}`,
        config.limits.registrationPerEmailPerHour,
        3600_000
      );
      if (!emailGate.allowed) throw new ApiError(429, 'rate_limited', 'Too many requests', 'محاولات كتير');
    }
    const result = await registration.submit(ctx.body, { req: ctx.req });
    if (!result.ok) throw new ApiError(422, 'validation_failed', 'Validation failed', 'بيانات غير صحيحة', { fields: result.errors });
    return { status: 201, body: { reference: result.reference, status: result.autoApproved ? 'approved' : 'pending' } };
  }
});

def({
  method: 'GET',
  path: '/registrations',
  tags: ['registration'],
  summary: 'List registration requests',
  auth: 'platform',
  permission: 'control.registrations.view',
  query: ['status', 'q', 'from', 'to', 'system', 'page', 'per_page'],
  handler: (ctx) => {
    const result = registration.list({
      status: String(ctx.query.status || 'all'),
      q: String(ctx.query.q || ''),
      from: String(ctx.query.from || ''),
      to: String(ctx.query.to || ''),
      system: String(ctx.query.system || ''),
      page: Math.max(1, Number(ctx.query.page || 1)),
      perPage: Math.min(100, Number(ctx.query.per_page || 20))
    });
    return {
      status: 200,
      body: {
        data: result.rows,
        meta: { total: result.total, page: result.page, pages: result.pages, counts: registration.statusCounts() }
      }
    };
  }
});

def({
  method: 'GET',
  path: '/registrations/:id',
  tags: ['registration'],
  summary: 'One registration request with review defaults',
  auth: 'platform',
  permission: 'control.registrations.view',
  handler: (ctx) => {
    const request = registration.get(ctx.params.id);
    if (!request) throw new ApiError(404, 'not_found', 'Request not found', 'الطلب مش موجود');
    const defaultPlan = plansService.defaultPlanForSystem(request.requested_system);
    return {
      status: 200,
      body: {
        request,
        defaults: {
          plan_code: defaultPlan ? defaultPlan.code : null,
          trial_mode: settings.get('trial.enabled', true) ? 'default' : 'none',
          trial_default_days: settings.get('trial.default_days', 7)
        }
      }
    };
  }
});

def({
  method: 'POST',
  path: '/registrations/:id/approve',
  tags: ['registration'],
  summary: 'Approve a request: creates the tenant, owner, subscription and branding',
  auth: 'platform',
  permission: 'control.registrations.review',
  csrf: true,
  idempotent: true,
  body: { plan_code: 'string', system: 'store | seller | ship | business', name: 'string', slug: 'string', logo_url: 'string', owner_email: 'string', owner_name: 'string', password: 'string', months: 'number', amount: 'number', trial_mode: 'default | none | custom | active', trial_days: 'number', note: 'string' },
  handler: async (ctx) => {
    try {
      const result = await registration.approve({
        requestId: ctx.params.id,
        actor: { id: ctx.user.id },
        req: ctx.req,
        options: {
          planCode: ctx.body.plan_code,
          system: ctx.body.system,
          name: ctx.body.name,
          slug: ctx.body.slug,
          logoUrl: ctx.body.logo_url,
          ownerEmail: ctx.body.owner_email,
          ownerName: ctx.body.owner_name,
          password: ctx.body.password,
          months: ctx.body.months,
          amount: ctx.body.amount,
          trial: { mode: ctx.body.trial_mode, days: ctx.body.trial_days },
          note: ctx.body.note
        }
      });
      return { status: 200, body: result };
    } catch (err) {
      throw new ApiError(409, 'approval_failed', err.message, 'تعذر اعتماد الطلب');
    }
  }
});

def({
  method: 'POST',
  path: '/registrations/:id/reject',
  tags: ['registration'],
  summary: 'Reject a registration request with a reason',
  auth: 'platform',
  permission: 'control.registrations.review',
  csrf: true,
  idempotent: true,
  body: { note: 'string' },
  handler: (ctx) => {
    try {
      registration.reject({ requestId: ctx.params.id, actor: { id: ctx.user.id }, req: ctx.req, note: ctx.body.note });
      return { status: 200, body: { ok: true } };
    } catch (err) {
      throw new ApiError(409, 'reject_failed', err.message, 'تعذر رفض الطلب');
    }
  }
});

def({
  method: 'POST',
  path: '/registrations/:id/request-info',
  tags: ['registration'],
  summary: 'Ask the applicant for more information',
  auth: 'platform',
  permission: 'control.registrations.review',
  csrf: true,
  idempotent: true,
  body: { note: 'string' },
  handler: (ctx) => {
    try {
      registration.requestInfo({ requestId: ctx.params.id, actor: { id: ctx.user.id }, req: ctx.req, note: ctx.body.note });
      return { status: 200, body: { ok: true } };
    } catch (err) {
      throw new ApiError(409, 'request_info_failed', err.message, 'تعذر إرسال الطلب');
    }
  }
});

// ── Tenants (platform) ─────────────────────────────────────────────────────
def({
  method: 'GET',
  path: '/tenants',
  tags: ['tenants'],
  summary: 'List tenants with subscription status',
  auth: 'platform',
  permission: 'control.tenants.view',
  query: ['status', 'q', 'plan', 'from', 'to', 'page', 'per_page'],
  handler: (ctx) => {
    const result = tenantsService.list({
      status: String(ctx.query.status || 'all'),
      q: String(ctx.query.q || ''),
      planCode: String(ctx.query.plan || ''),
      from: String(ctx.query.from || ''),
      to: String(ctx.query.to || ''),
      page: Math.max(1, Number(ctx.query.page || 1)),
      perPage: Math.min(100, Number(ctx.query.per_page || 20))
    });
    return { status: 200, body: { data: result.rows, meta: { total: result.total, page: result.page, pages: result.pages } } };
  }
});

def({
  method: 'POST',
  path: '/tenants',
  tags: ['tenants'],
  summary: 'Create a tenant manually (owner gets a setup link, no initial password)',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  idempotent: true,
  body: {
    company_name: 'string',
    full_name: 'string',
    email: 'string',
    phone: 'string',
    city: 'string',
    plan_code: 'string',
    trial_mode: 'none | trial',
    trial_days: 'number'
  },
  handler: async (ctx) => {
    const result = await tenantsService.createManual(ctx.body, { actor: ctx.user, req: ctx.req });
    if (!result.ok) throw new ApiError(422, 'validation_failed', 'Validation failed', 'بيانات غير صحيحة', { fields: result.errors });
    return { status: 201, body: result };
  }
});

def({
  method: 'GET',
  path: '/tenants/:id',
  tags: ['tenants'],
  summary: 'Tenant account metadata, subscription, members, branding and history',
  auth: 'platform',
  permission: 'control.tenants.view',
  handler: (ctx) => {
    const detail = tenantsService.detail(ctx.params.id);
    if (!detail) throw new ApiError(404, 'not_found', 'Tenant not found', 'الحساب مش موجود');
    return { status: 200, body: detail };
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/impersonate',
  tags: ['tenants'],
  summary: 'Open the tenant workspace as its owner, for an hour',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  handler: (ctx) => {
    try {
      const result = auth.impersonate({ tenantId: ctx.params.id, actor: { id: ctx.user.id }, req: ctx.req, res: ctx.res });
      audit.log(ctx.req, {
        action: 'tenant.impersonated',
        entityType: 'tenant',
        entityId: result.tenant.id,
        tenantId: result.tenant.id,
        meta: { owner: result.owner.email, expiresAt: result.expiresAt }
      });
      return { status: 200, body: result };
    } catch (err) {
      throw new ApiError(409, 'impersonation_failed', err.message, 'تعذر الدخول كحساب العميل');
    }
  }
});

def({
  method: 'GET',
  path: '/tenants/:id/notices',
  tags: ['tenants'],
  summary: 'Notices sent to a tenant, with their read receipts',
  auth: 'platform',
  permission: 'control.tenants.view',
  handler: (ctx) => {
    const noticesService = require('../services/notices');
    return { status: 200, body: { data: noticesService.forTenant(ctx.params.id, 20) } };
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/notices',
  tags: ['tenants'],
  summary: 'Send a notice to a tenant',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  body: { body: 'string' },
  handler: (ctx) => {
    try {
      const noticesService = require('../services/notices');
      const created = noticesService.create({
        tenantId: ctx.params.id,
        body: ctx.body.body,
        sentBy: ctx.user.id,
        req: ctx.req
      });
      audit.log(ctx.req, {
        action: 'tenant.notice_sent',
        entityType: 'tenant',
        entityId: String(ctx.params.id),
        tenantId: String(ctx.params.id),
        meta: { noticeId: created.id, length: String(ctx.body.body || '').length }
      });
      return { status: 201, body: created };
    } catch (err) {
      throw new ApiError(422, 'notice_failed', err.message, 'تعذر إرسال الإشعار');
    }
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/payment-lock',
  tags: ['tenants'],
  summary: 'Lock the workspace until a date, or lift the lock',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  idempotent: true,
  body: { until: 'date (YYYY-MM-DD), empty to lift the lock' },
  handler: (ctx) => {
    const raw = String(ctx.body.until || '').trim();
    const until = raw ? new Date(`${raw}T23:59:59.000Z`) : null;
    if (raw && Number.isNaN(until.getTime())) {
      throw new ApiError(422, 'invalid_date', 'Use a real date', 'التاريخ غير صحيح');
    }
    db.run('UPDATE tenants SET payment_lock_until = ?, updated_at = ? WHERE id = ?', [
      until ? until.toISOString() : null,
      new Date().toISOString(),
      String(ctx.params.id)
    ]);
    audit.log(ctx.req, {
      action: until ? 'tenant.payment_locked' : 'tenant.payment_unlocked',
      entityType: 'tenant',
      entityId: String(ctx.params.id),
      tenantId: String(ctx.params.id),
      meta: { until: until ? until.toISOString() : null }
    });
    return { status: 200, body: { ok: true, until: until ? until.toISOString() : null } };
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/status',
  tags: ['tenants'],
  summary: 'Activate, suspend or close a tenant',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  idempotent: true,
  body: { status: 'active | suspended | closed', note: 'string' },
  handler: (ctx) => {
    try {
      const tenant = tenantsService.setStatus({
        tenantId: ctx.params.id,
        status: String(ctx.body.status || ''),
        actor: ctx.user,
        req: ctx.req,
        note: ctx.body.note
      });
      return { status: 200, body: { tenant } };
    } catch (err) {
      throw new ApiError(400, 'invalid_request', err.message, 'طلب غير صحيح');
    }
  }
});

def({
  method: 'POST',
  path: '/auth/password',
  tags: ['auth'],
  summary: 'Change your own password (needs the current one; revokes the other sessions)',
  auth: 'any',
  csrf: true,
  body: { current_password: 'string', new_password: 'string' },
  handler: async (ctx) => {
    const user = db.get('SELECT * FROM users WHERE id = ?', [ctx.user.id]);
    if (!user || !user.password_hash) throw new ApiError(400, 'no_password', 'No password set', 'مفيش كلمة مرور متسجلة');
    const ok = await security.verifyPassword(String(ctx.body.current_password || ''), user.password_hash);
    if (!ok) throw new ApiError(403, 'wrong_password', 'Current password is wrong', 'كلمة المرور الحالية غير صحيحة');
    const next = String(ctx.body.new_password || '');
    const minLength = Number(settings.get('security.password_min_length', 10)) || 10;
    if (next.length < minLength) {
      throw new ApiError(400, 'weak_password', `At least ${minLength} characters`, `لازم ${minLength} حرف على الأقل`);
    }
    await auth.setPassword({ userId: user.id, password: next, minLength });
    sessions.revokeAllForUser(user.id);
    audit.log(ctx.req, { action: 'user.password_changed', entityType: 'user', entityId: user.id, tenantId: user.tenant_id || null });
    return { status: 200, body: { ok: true } };
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/owner-password',
  tags: ['tenants'],
  summary: "Set the owner's password directly (generated if empty), returned once, never logged",
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  body: { password: 'string' },
  handler: async (ctx) => {
    const tenant = tenantsService.get(ctx.params.id);
    if (!tenant || !tenant.owner_user_id) throw new ApiError(404, 'not_found', 'Tenant or owner not found', 'الحساب مش موجود');
    const provided = String(ctx.body.password || '').trim();
    const minLength = Number(settings.get('security.password_min_length', 10)) || 10;
    const password = provided || security.generatePassword(14);
    if (password.length < minLength) {
      throw new ApiError(400, 'weak_password', `At least ${minLength} characters`, `لازم ${minLength} حرف على الأقل`);
    }
    await auth.setPassword({ userId: tenant.owner_user_id, password, minLength });
    sessions.revokeAllForUser(tenant.owner_user_id);
    // The value is deliberately not in the audit row: the row records that it
    // happened, not what it was.
    audit.log(ctx.req, { action: 'tenant.owner_password_set', entityType: 'user', entityId: tenant.owner_user_id, tenantId: tenant.id, meta: { generated: !provided } });
    return { status: 200, body: { password, generated: !provided } };
  }
});

def({
  method: 'GET',
  path: '/tenants/:id/database',
  tags: ['tenants'],
  summary: "Read a tenant's database provisioning state",
  auth: 'platform',
  permission: 'control.tenants.manage',
  handler: (ctx) => ({ status: 200, body: tenantDb.state(ctx.params.id) })
});

def({
  path: '/tenants/:id/database',
  method: 'POST',
  tags: ['tenants'],
  summary: 'Save the tenant Supabase project URL and service key (encrypted, nothing switched)',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  body: { provider: 'string', project_url: 'string', service_key: 'string', connection_string: 'string' },
  handler: (ctx) => {
    const result = tenantDb.saveCredentials({
      tenantId: ctx.params.id,
      provider: ctx.body.provider,
      projectUrl: ctx.body.project_url,
      serviceKey: ctx.body.service_key,
      connectionString: ctx.body.connection_string || null,
      actor: ctx.user,
      req: ctx.req
    });
    if (!result.ok) throw new ApiError(400, 'invalid_project', result.reason, result.reason);
    return { status: 200, body: { status: result.status } };
  }
});

def({
  path: '/tenants/:id/database/verify',
  method: 'POST',
  tags: ['tenants'],
  summary: 'Verify the saved project answers with the stored key (real request, nothing switched)',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  handler: async (ctx) => {
    const result = await tenantDb.verify({ tenantId: ctx.params.id, actor: ctx.user, req: ctx.req });
    if (!result.ok) throw new ApiError(422, 'verify_failed', result.reason, result.reason);
    return { status: 200, body: { status: 'verified' } };
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/database/provision',
  tags: ['tenants'],
  summary: "Create the schema inside the tenant's own project (never drops anything, resumable)",
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  handler: async (ctx) => {
    const result = await tenantDb.provision({ tenantId: ctx.params.id, actor: ctx.user, req: ctx.req });
    if (!result.ok) throw new ApiError(422, 'provision_failed', result.reason, result.reason);
    return { status: 200, body: { schema_version: result.schemaVersion, applied: result.applied } };
  }
});

def({
  method: 'GET',
  path: '/tenants/:id/purge',
  tags: ['tenants'],
  summary: 'What is attached to a tenant, and whether anything forbids removing it',
  auth: 'platform',
  permission: 'control.tenants.purge',
  handler: (ctx) => {
    try {
      return { status: 200, body: require('../services/tenantPurge').inspect(ctx.params.id) };
    } catch (err) {
      throw new ApiError(404, 'not_found', err.message, 'الحساب مش موجود');
    }
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/purge',
  tags: ['tenants'],
  summary: 'Remove a tenant for good: refuses while anything live is attached',
  auth: 'platform',
  permission: 'control.tenants.purge',
  csrf: true,
  idempotent: false,
  body: { confirm_slug: 'string' },
  handler: (ctx) => {
    try {
      const out = require('../services/tenantPurge').purge({
        tenantId: ctx.params.id,
        confirmSlug: String(ctx.body.confirm_slug || ''),
        actor: ctx.user,
        req: ctx.req
      });
      return { status: 200, body: out };
    } catch (err) {
      throw new ApiError(409, 'purge_refused', err.message, 'مش هينفع يتمسح');
    }
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/database/attach',
  tags: ['tenants'],
  summary: 'Verify the project, create the schema, copy the rows, count them, and switch the tenant onto it',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  handler: async (ctx) => {
    const result = await tenantDb.attach({ tenantId: ctx.params.id, actor: ctx.user, req: ctx.req });
    // A refusal is an answer, not an error: the screen shows which step failed
    // and the reason in the project's own words.
    return { status: 200, body: result };
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/database/test',
  tags: ['tenants'],
  summary: 'Test the saved connection and report each step',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  handler: async (ctx) => ({
    status: 200,
    body: await tenantDb.testConnection({ tenantId: ctx.params.id, actor: ctx.user, req: ctx.req })
  })
});

// ── The one-click connect ─────────────────────────────────────────────────
// The manual endpoints above stay exactly as they are. These four are the
// OAuth path beside them: the platform's app credentials, the button that
// starts a flow, the callback that finishes it, and the pick of a project when
// the grant reaches more than one.

def({
  method: 'GET',
  path: '/control/supabase-app',
  tags: ['control'],
  summary: "ZENO's own Supabase OAuth app: whether it is set, never its secret",
  auth: 'platform',
  permission: 'control.settings.manage',
  handler: () => ({ status: 200, body: supabaseConnect.appStatus() })
});

def({
  method: 'POST',
  path: '/control/supabase-app',
  tags: ['control'],
  summary: "Save ZENO's Supabase OAuth client id and secret once, encrypted",
  auth: 'platform',
  permission: 'control.settings.manage',
  csrf: true,
  body: { client_id: 'string', client_secret: 'string' },
  handler: (ctx) => {
    const result = supabaseConnect.saveApp({
      clientId: ctx.body.client_id,
      clientSecret: ctx.body.client_secret,
      actorId: ctx.user ? ctx.user.id : null
    });
    if (!result.ok) throw new ApiError(422, 'invalid_app', result.reason, result.reason);
    audit.log(ctx.req, { action: 'platform.supabase_app_saved', entityType: 'platform_setting', entityId: 'supabase.oauth_app' });
    return { status: 200, body: { ok: true, replaced: result.replaced, status: supabaseConnect.appStatus() } };
  }
});

def({
  method: 'POST',
  path: '/registrations/:id/database/oauth/start',
  tags: ['registrations'],
  summary: "Start the Supabase connect for a client waiting for approval",
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  handler: (ctx) => {
    const result = tenantDb.startOAuth({
      registrationId: ctx.params.id,
      actor: ctx.user,
      sessionId: ctx.session ? ctx.session.id : null,
      req: ctx.req
    });
    if (!result.ok) throw new ApiError(409, 'oauth_not_ready', result.reason, result.reason);
    return { status: 200, body: { url: result.url, expires_at: result.expires_at } };
  }
});

def({
  method: 'POST',
  path: '/registrations/:id/database/project',
  tags: ['registrations'],
  summary: 'Keep the Supabase project the Founder picked for this client',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  body: { ref: 'string' },
  handler: (ctx) => {
    const result = tenantDb.bindRegistrationProject({
      registrationId: ctx.params.id,
      ref: ctx.body.ref,
      actor: ctx.user,
      req: ctx.req
    });
    if (!result.ok) throw new ApiError(422, 'project_not_chosen', result.reason, result.reason);
    return { status: 200, body: { ok: true, project_ref: result.project_ref, project_name: result.project_name } };
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/database/oauth/start',
  tags: ['tenants'],
  summary: 'Start the Supabase OAuth connect for a tenant and return the authorize URL',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  handler: (ctx) => {
    const result = tenantDb.startOAuth({
      tenantId: ctx.params.id,
      actor: ctx.user,
      sessionId: ctx.session ? ctx.session.id : null,
      req: ctx.req
    });
    if (!result.ok) throw new ApiError(409, 'oauth_not_ready', result.reason, result.reason);
    return { status: 200, body: { url: result.url, expires_at: result.expires_at } };
  }
});

/**
 * Where Supabase sends him back.
 *
 * The tenant is not in the URL: the state row decides which tenant the attempt
 * belongs to, and a state that belongs to another tenant or another person is
 * refused rather than redirected into the right one.
 */
def({
  method: 'POST',
  path: '/database/oauth/finish',
  tags: ['tenants'],
  summary: 'Finish a Supabase OAuth connect: prove the state, trade the code, pick up the project',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: false,
  body: { state: 'string', code: 'string', error: 'string' },
  handler: async (ctx) => ({
    status: 200,
    body: await tenantDb.finishOAuth({
      state: ctx.body.state,
      code: ctx.body.code,
      error: ctx.body.error || null,
      actor: ctx.user,
      sessionId: ctx.session ? ctx.session.id : null,
      req: ctx.req
    })
  })
});

def({
  method: 'POST',
  path: '/tenants/:id/database/detach',
  tags: ['tenants'],
  summary: "Detach a tenant from his own project and return him to the platform database",
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  body: { copy_back: 'boolean' },
  handler: async (ctx) => ({
    status: 200,
    body: await tenantDb.detach({
      tenantId: ctx.params.id,
      actor: ctx.user,
      req: ctx.req,
      copyBack: ctx.body.copy_back === true || ctx.body.copy_back === 'true'
    })
  })
});

def({
  method: 'POST',
  path: '/tenants/:id/database/oauth/project',
  tags: ['tenants'],
  summary: "Attach the project he picked: read its key, create ZENO's role, then verify, copy and switch",
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  body: { ref: 'string' },
  handler: async (ctx) => ({
    status: 200,
    body: await tenantDb.completeOAuthProject({
      tenantId: ctx.params.id,
      ref: ctx.body.ref,
      actor: ctx.user,
      req: ctx.req
    })
  })
});

def({
  method: 'POST',
  path: '/tenants/:id/extend-trial',
  tags: ['tenants'],
  summary: 'Extend a trial by N days (audited, keeps all data)',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  idempotent: true,
  body: { days: 'number' },
  handler: (ctx) => {
    const days = Number(ctx.body.days);
    if (!Number.isFinite(days) || days <= 0 || days > 365) {
      throw new ApiError(400, 'invalid_days', 'Days must be between 1 and 365', 'عدد أيام غير صحيح');
    }
    try {
      const trialEndsAt = subscriptions.extendTrial({ tenantId: ctx.params.id, days, actorId: ctx.user.id });
      audit.log(ctx.req, {
        action: 'trial.extended',
        entityType: 'tenant',
        entityId: ctx.params.id,
        tenantId: ctx.params.id,
        meta: { days }
      });
      return { status: 200, body: { trial_ends_at: trialEndsAt } };
    } catch (err) {
      throw new ApiError(409, 'extend_failed', err.message, 'تعذر تمديد التجربة');
    }
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/setup-link',
  tags: ['tenants'],
  summary: 'Issue a fresh single-use setup link for the tenant owner',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  idempotent: true,
  handler: (ctx) => {
    const tenant = tenantsService.get(ctx.params.id);
    if (!tenant || !tenant.owner_user_id) throw new ApiError(404, 'not_found', 'Tenant or owner not found', 'الحساب مش موجود');
    tokens.invalidateAll(tenant.owner_user_id, 'account_setup');
    const created = tokens.create(tenant.owner_user_id, 'account_setup', { ttlHours: 72, createdBy: ctx.user.id });
    audit.log(ctx.req, {
      action: 'tenant.setup_link_issued',
      entityType: 'user',
      entityId: tenant.owner_user_id,
      tenantId: tenant.id
    });
    return { status: 200, body: { setup_url: `${config.publicBaseUrl}/set-password?token=${created.token}` } };
  }
});

def({
  method: 'POST',
  path: '/tenants/:id/reset-owner-password',
  tags: ['tenants'],
  summary: 'Founder-issued credential reset: new single-use setup link, all sessions revoked, audited',
  auth: 'platform',
  permission: 'control.tenants.manage',
  csrf: true,
  idempotent: true,
  handler: (ctx) => {
    const tenant = tenantsService.get(ctx.params.id);
    if (!tenant || !tenant.owner_user_id) throw new ApiError(404, 'not_found', 'Tenant or owner not found', 'الحساب مش موجود');
    const owner = db.get('SELECT * FROM users WHERE id = ?', [tenant.owner_user_id]);
    tokens.invalidateAll(owner.id, 'account_setup');
    const created = tokens.create(owner.id, 'account_setup', { ttlHours: 72, createdBy: ctx.user.id });
    db.run("UPDATE users SET password_hash = NULL, updated_at = ? WHERE id = ?", [new Date().toISOString(), owner.id]);
    require('../core/sessions').revokeAllForUser(owner.id);
    notifications.notify({
      userId: owner.id,
      tenantId: tenant.id,
      templateKey: 'password.reset_issued',
      locale: 'ar',
      vars: {}
    });
    audit.log(ctx.req, {
      action: 'tenant.password_reset_issued',
      entityType: 'user',
      entityId: owner.id,
      tenantId: tenant.id,
      meta: { by: 'founder' }
    });
    return { status: 200, body: { setup_url: `${config.publicBaseUrl}/set-password?token=${created.token}` } };
  }
});


// ── Billing: invoices, payments, plan changes (Phase 3) ────────────────────
def({
  method: 'GET',
  path: '/billing/invoices',
  tags: ['billing'],
  summary: 'Platform invoices with filters',
  auth: 'platform',
  permission: 'control.billing.view',
  query: ['status', 'tenant_id', 'q', 'from', 'to', 'page', 'per_page'],
  handler: (ctx) => {
    const result = billing.listInvoices({
      status: String(ctx.query.status || 'all'),
      tenantId: ctx.query.tenant_id || null,
      q: String(ctx.query.q || ''),
      from: String(ctx.query.from || ''),
      to: String(ctx.query.to || ''),
      page: Math.max(1, Number(ctx.query.page || 1)),
      perPage: Math.min(100, Number(ctx.query.per_page || 20))
    });
    return { status: 200, body: { data: result.rows, meta: { total: result.total, page: result.page, pages: result.pages } } };
  }
});

def({
  method: 'GET',
  path: '/billing/invoices/:id',
  tags: ['billing'],
  summary: 'One invoice with items and declared payments',
  auth: 'platform',
  permission: 'control.billing.view',
  handler: (ctx) => {
    const invoice = billing.getInvoice(ctx.params.id);
    if (!invoice) throw new ApiError(404, 'not_found', 'Invoice not found', 'الفاتورة مش موجودة');
    return { status: 200, body: { invoice } };
  }
});

def({
  method: 'POST',
  path: '/billing/invoices',
  tags: ['billing'],
  summary: 'Issue a subscription or manual invoice for a tenant',
  auth: 'platform',
  permission: 'control.billing.manage',
  csrf: true,
  idempotent: true,
  body: { tenant_id: 'string', plan_code: 'string', billing_cycle: 'monthly | annual', kind: 'subscription | renewal | manual', notes: 'string' },
  handler: (ctx) => {
    const tenant = tenantsService.get(String(ctx.body.tenant_id || ''));
    if (!tenant) throw new ApiError(404, 'not_found', 'Tenant not found', 'الحساب مش موجود');
    const plan = plansService.getByCode(String(ctx.body.plan_code || '')) || plansService.getById((subscriptions.currentForTenant(tenant.id) || {}).plan_id);
    if (!plan) throw new ApiError(422, 'plan_required', 'A plan is required', 'مطلوب باقة');
    const cycle = ctx.body.billing_cycle === 'annual' ? 'annual' : 'monthly';
    const sub = subscriptions.currentForTenant(tenant.id);
    const invoice = billing.createInvoice({
      tenantId: tenant.id,
      subscriptionId: sub ? sub.id : null,
      planId: plan.id,
      kind: ['subscription', 'renewal', 'manual'].includes(ctx.body.kind) ? ctx.body.kind : 'subscription',
      billingCycle: cycle,
      items: [
        {
          description: `${plan.name_ar} — ${cycle === 'annual' ? 'سنوي' : 'شهري'}`,
          quantity: 1,
          unit_amount: cycle === 'annual' ? plan.price_annual : plan.price_monthly,
          amount: cycle === 'annual' ? plan.price_annual : plan.price_monthly
        }
      ],
      notes: ctx.body.notes,
      createdBy: ctx.user.id
    });
    notifications.notify({
      userId: tenant.owner_user_id,
      tenantId: tenant.id,
      templateKey: 'invoice.issued',
      locale: 'ar',
      vars: { total: invoice.total, number: invoice.number, company: tenant.name }
    });
    audit.log(ctx.req, { action: 'invoice.created', entityType: 'platform_invoice', entityId: invoice.id, tenantId: tenant.id, meta: { total: invoice.total } });
    return { status: 201, body: { invoice } };
  }
});

def({
  method: 'POST',
  path: '/billing/invoices/:id/void',
  tags: ['billing'],
  summary: 'Void an unpaid invoice',
  auth: 'platform',
  permission: 'control.billing.manage',
  csrf: true,
  idempotent: true,
  body: { note: 'string' },
  handler: (ctx) => {
    try {
      const invoice = billing.voidInvoice({ id: ctx.params.id, actorId: ctx.user.id, note: ctx.body.note });
      audit.log(ctx.req, { action: 'invoice.voided', entityType: 'platform_invoice', entityId: invoice.id, tenantId: invoice.tenant_id });
      return { status: 200, body: { invoice } };
    } catch (err) {
      throw new ApiError(409, 'void_failed', err.message, 'تعذر إلغاء الفاتورة');
    }
  }
});

def({
  method: 'GET',
  path: '/billing/payments',
  tags: ['billing'],
  summary: 'Declared and confirmed payments',
  auth: 'platform',
  permission: 'control.billing.view',
  query: ['status', 'tenant_id', 'from', 'to', 'page', 'per_page'],
  handler: (ctx) => {
    const result = billing.listPayments({
      status: String(ctx.query.status || 'all'),
      tenantId: ctx.query.tenant_id || null,
      from: String(ctx.query.from || ''),
      to: String(ctx.query.to || ''),
      page: Math.max(1, Number(ctx.query.page || 1)),
      perPage: Math.min(100, Number(ctx.query.per_page || 20))
    });
    return { status: 200, body: { data: result.rows, meta: { total: result.total, page: result.page, pages: result.pages } } };
  }
});

def({
  method: 'POST',
  path: '/billing/payments',
  tags: ['billing'],
  summary: 'Record a payment the platform received (bank transfer or cash) as pending',
  auth: 'platform',
  permission: 'control.billing.manage',
  csrf: true,
  idempotent: true,
  body: { invoice_id: 'string', method: 'manual_bank_transfer | cash', reference: 'string', amount: 'number', note: 'string' },
  handler: (ctx) => {
    const invoice = billing.getInvoice(String(ctx.body.invoice_id || ''));
    if (!invoice) throw new ApiError(404, 'not_found', 'Invoice not found', 'الفاتورة مش موجودة');
    try {
      const payment = billing.declarePayment({
        invoiceId: invoice.id,
        tenantId: invoice.tenant_id,
        method: ctx.body.method === 'cash' ? 'cash' : 'manual_bank_transfer',
        reference: ctx.body.reference,
        amount: ctx.body.amount,
        declaredBy: ctx.user.id,
        note: ctx.body.note
      });
      audit.log(ctx.req, { action: 'payment.recorded', entityType: 'payment', entityId: payment.id, tenantId: invoice.tenant_id, meta: { amount: payment.amount, method: payment.method } });
      return { status: 201, body: { payment } };
    } catch (err) {
      throw new ApiError(409, 'payment_failed', err.message, 'تعذر تسجيل الدفعة');
    }
  }
});

def({
  method: 'POST',
  path: '/billing/payments/:id/confirm',
  tags: ['billing'],
  summary: 'Confirm a payment (authorised users only) — this is what activates a paid subscription',
  auth: 'platform',
  permission: 'control.billing.manage',
  csrf: true,
  idempotent: true,
  body: { note: 'string' },
  handler: (ctx) => {
    try {
      const result = billing.confirmPayment({ paymentId: ctx.params.id, actorId: ctx.user.id, actorLabel: ctx.user.email, note: ctx.body.note });
      audit.log(ctx.req, {
        action: 'payment.confirmed',
        entityType: 'payment',
        entityId: ctx.params.id,
        tenantId: result.payment.tenant_id,
        meta: { amount: result.payment.amount, invoice: result.invoice.number }
      });
      return { status: 200, body: result };
    } catch (err) {
      throw new ApiError(409, 'confirm_failed', err.message, 'تعذر تأكيد الدفعة');
    }
  }
});

def({
  method: 'POST',
  path: '/billing/payments/:id/reject',
  tags: ['billing'],
  summary: 'Reject a declared payment with a reason',
  auth: 'platform',
  permission: 'control.billing.manage',
  csrf: true,
  idempotent: true,
  body: { reason: 'string' },
  handler: (ctx) => {
    try {
      const payment = billing.rejectPayment({ paymentId: ctx.params.id, actorId: ctx.user.id, reason: ctx.body.reason });
      audit.log(ctx.req, { action: 'payment.rejected', entityType: 'payment', entityId: payment.id, tenantId: payment.tenant_id, outcome: 'failed' });
      return { status: 200, body: { payment } };
    } catch (err) {
      throw new ApiError(409, 'reject_failed', err.message, 'تعذر رفض الدفعة');
    }
  }
});

def({
  method: 'GET',
  path: '/billing/plan-changes',
  tags: ['billing'],
  summary: 'Plan change requests waiting for the Founder',
  auth: 'platform',
  permission: 'control.billing.manage',
  handler: () => ({ status: 200, body: { requests: billing.listOpenRequests() } })
});

def({
  method: 'POST',
  path: '/billing/plan-changes/:id/reject',
  tags: ['billing'],
  summary: 'Turn a plan change request down',
  auth: 'platform',
  permission: 'control.billing.manage',
  csrf: true,
  idempotent: true,
  body: { note: 'string' },
  handler: (ctx) => {
    try {
      const change = billing.rejectPlanChange({ changeId: ctx.params.id, actorId: ctx.user.id, note: ctx.body.note });
      audit.log(ctx.req, {
        action: 'plan_change.rejected',
        entityType: 'plan_change',
        entityId: change.id,
        tenantId: change.tenant_id
      });
      return { status: 200, body: { change } };
    } catch (err) {
      throw new ApiError(409, 'reject_failed', err.message, 'تعذر رفض الطلب');
    }
  }
});

def({
  method: 'POST',
  path: '/billing/plan-changes',
  tags: ['billing'],
  summary: 'Quote and start a plan change: upgrade invoices the prorated difference, downgrade is scheduled',
  auth: 'platform',
  permission: 'control.billing.manage',
  csrf: true,
  idempotent: true,
  body: { tenant_id: 'string', to_plan: 'string', note: 'string' },
  handler: (ctx) => {
    try {
      const result = billing.requestPlanChange({
        tenantId: String(ctx.body.tenant_id || ''),
        toPlanCode: String(ctx.body.to_plan || ''),
        actorId: ctx.user.id,
        requestedBy: ctx.user.id,
        note: ctx.body.note
      });
      audit.log(ctx.req, {
        action: 'plan_change.requested',
        entityType: 'plan_change',
        entityId: result.change.id,
        tenantId: String(ctx.body.tenant_id || ''),
        meta: { kind: result.change.kind, amount_due: result.quote.amountDue, credit: result.quote.credit }
      });
      return { status: 201, body: result };
    } catch (err) {
      throw new ApiError(409, 'plan_change_failed', err.message, 'تعذر تنفيذ تغيير الباقة');
    }
  }
});

def({
  method: 'POST',
  path: '/billing/plan-changes/:id/apply',
  tags: ['billing'],
  summary: 'Apply a plan change manually (off-platform payment already confirmed by the Founder)',
  auth: 'platform',
  permission: 'control.billing.manage',
  csrf: true,
  idempotent: true,
  body: { note: 'string' },
  handler: (ctx) => {
    try {
      const change = billing.applyPlanChange({ changeId: ctx.params.id, actorId: ctx.user.id });
      audit.log(ctx.req, { action: 'plan_change.applied', entityType: 'plan_change', entityId: change.id, tenantId: change.tenant_id });
      return { status: 200, body: { change } };
    } catch (err) {
      throw new ApiError(409, 'apply_failed', err.message, 'تعذر تطبيق تغيير الباقة');
    }
  }
});

def({
  method: 'GET',
  path: '/tenant/billing',
  tags: ['billing'],
  summary: 'Current tenant invoices, payments and plan changes',
  auth: 'tenant',
  permission: 'app.billing.view',
  handler: (ctx) => {
    const invoices = billing.listInvoices({ tenantId: ctx.tenant.id, perPage: 50 });
    return {
      status: 200,
      body: {
        invoices: invoices.rows,
        payments: billing.listPayments({ tenantId: ctx.tenant.id, perPage: 50 }).rows,
        plan_changes: billing.listPlanChanges(ctx.tenant.id),
        subscription: subscriptions.currentForTenant(ctx.tenant.id)
      }
    };
  }
});

def({
  method: 'POST',
  path: '/tenant/billing/payments',
  tags: ['billing'],
  summary: 'Declare a bank transfer or cash payment for an invoice (pending until the platform confirms it)',
  auth: 'tenant',
  permission: 'app.billing.declare',
  csrf: true,
  idempotent: true,
  body: { invoice_id: 'string', method: 'manual_bank_transfer | cash', reference: 'string', amount: 'number', note: 'string' },
  handler: (ctx) => {
    try {
      const payment = billing.declarePayment({
        invoiceId: String(ctx.body.invoice_id || ''),
        tenantId: ctx.tenant.id,
        method: ctx.body.method === 'cash' ? 'cash' : 'manual_bank_transfer',
        reference: ctx.body.reference,
        amount: ctx.body.amount,
        declaredBy: ctx.user.id,
        note: ctx.body.note
      });
      audit.log(ctx.req, {
        action: 'payment.declared',
        entityType: 'payment',
        entityId: payment.id,
        tenantId: ctx.tenant.id,
        meta: { amount: payment.amount, invoice: payment.invoice_id }
      });
      return { status: 201, body: { payment, note: 'A platform user must confirm this payment before it activates anything.' } };
    } catch (err) {
      throw new ApiError(409, 'declare_failed', err.message, 'تعذر تسجيل الدفعة');
    }
  }
});

def({
  method: 'POST',
  path: '/tenant/plan-changes',
  tags: ['billing'],
  summary: 'Ask to move plan: records a request the Founder reviews; nothing is charged and nothing moves',
  auth: 'tenant',
  permission: 'app.subscription.request',
  csrf: true,
  idempotent: true,
  body: { to_plan: 'string', note: 'string' },
  handler: (ctx) => {
    try {
      const change = billing.requestChangeByTenant({
        tenantId: ctx.tenant.id,
        toPlanCode: String(ctx.body.to_plan || ''),
        requestedBy: ctx.user.id,
        note: ctx.body.note
      });
      audit.log(ctx.req, {
        action: 'plan_change.requested_by_tenant',
        entityType: 'plan_change',
        entityId: change.id,
        tenantId: ctx.tenant.id,
        meta: { kind: change.kind, to_plan: change.to_plan_id }
      });
      return { status: 201, body: { change } };
    } catch (err) {
      throw new ApiError(409, 'plan_change_failed', err.message, 'تعذر تنفيذ تغيير الباقة');
    }
  }
});

// ── Platform dashboard, settings, audit, profile ───────────────────────────
def({
  method: 'GET',
  path: '/control/money',
  tags: ['control'],
  summary: 'Money in, overdue and due dates aggregated from confirmed payments and open invoices',
  auth: 'platform',
  permission: 'control.billing.manage',
  handler: () => ({ status: 200, body: { ...controlMoney.summary(), dues: controlMoney.dueList(), systems: controlMoney.systemCounts() } })
});

def({
  method: 'GET',
  path: '/control/dashboard',
  tags: ['control'],
  summary: 'Platform metrics computed from the database',
  auth: 'platform',
  permission: 'control.dashboard.view',
  handler: () => ({ status: 200, body: tenantsService.metrics() })
});

def({
  method: 'GET',
  path: '/settings',
  tags: ['control'],
  summary: 'All platform settings',
  auth: 'platform',
  permission: 'control.settings.manage',
  handler: () => ({ status: 200, body: { settings: settings.all() } })
});

def({
  method: 'POST',
  path: '/settings',
  tags: ['control'],
  summary: 'Update platform branding, trial policy, security and currency settings',
  auth: 'platform',
  permission: 'control.settings.manage',
  csrf: true,
  idempotent: true,
  body: { brand_name: 'string', trial_default_days: 'number', security_session_hours: 'number' },
  handler: (ctx) => {
    const b = ctx.body;
    const updates = {};
    if (b.brand_name !== undefined || b.brand_color_navy !== undefined) {
      const hex = (v) => validate.hexColor(v);
      for (const [field, key, fallback] of [
        ['brand_color_navy', 'brand.color_navy', '#061426'],
        ['brand_color_electric', 'brand.color_electric', '#1B6BFF'],
        ['brand_color_cyan', 'brand.color_cyan', '#22D3EE']
      ]) {
        const value = hex(b[field]);
        if (b[field] !== undefined && !value) {
          throw new ApiError(422, 'invalid_colour', 'Invalid colour', 'لون غير صحيح', { field });
        }
        updates[key] = value || fallback;
      }
      updates['brand.name'] = validate.text(b.brand_name, { min: 1, max: 60 }) || 'ZENO';
      updates['brand.name_ar'] = validate.text(b.brand_name_ar, { min: 1, max: 60 }) || 'زينو للبرمجة';
      updates['brand.tagline'] = validate.text(b.brand_tagline, { max: 120 }) || 'POWER YOUR BUSINESS.';
      updates['brand.logo_url'] = validate.text(b.brand_logo_url, { max: 300 }) || '/brand/zeno-mark.png';
      updates['brand.support_email'] = validate.text(b.brand_support_email, { max: 160 }) || '';
    }
    if (b.trial_default_days !== undefined || b.registration_auto_approve !== undefined) {
      updates['registration.auto_approve'] = b.registration_auto_approve === true || b.registration_auto_approve === 'true';
      if (b.trial_auto_activate !== undefined) {
        updates['trial.auto_activate'] = b.trial_auto_activate === true || b.trial_auto_activate === 'true';
      }
      updates['trial.enabled'] = b.trial_enabled === true || b.trial_enabled === 'true';
      const days = Number(b.trial_default_days);
      if (b.trial_default_days !== undefined && (!Number.isFinite(days) || days < 0 || days > 365)) {
        throw new ApiError(422, 'invalid_trial_days', 'Invalid trial length', 'مدة غير صحيحة');
      }
      if (Number.isFinite(days)) updates['trial.default_days'] = Math.round(days);
      // The reminder job reads one number of days before the end, so the screen
      // writes one number to the key that job reads. A list here was a setting
      // nothing acted on.
      const reminderDays = Number(b.trial_reminder_days);
      if (b.trial_reminder_days !== undefined && (!Number.isFinite(reminderDays) || reminderDays < 0 || reminderDays > 60)) {
        throw new ApiError(422, 'invalid_reminder_days', 'Reminder days must be between 0 and 60', 'أيام التذكير لازم تكون من ٠ لـ ٦٠');
      }
      if (b.trial_reminder_days !== undefined) updates['trial_reminder_days'] = Math.round(reminderDays);
      updates['trial.expiry_behavior'] = ['read_only', 'suspend'].includes(b.trial_expiry_behavior) ? b.trial_expiry_behavior : 'read_only';
      const grace = Number(b.subscription_grace_days);
      updates['subscription.grace_days'] = Number.isFinite(grace) && grace >= 0 ? Math.round(grace) : 0;
    }
    if (b.security_session_hours !== undefined || b.security_password_min_length !== undefined) {
      const hours = Number(b.security_session_hours);
      updates['security.session_hours'] = Number.isFinite(hours) && hours > 0 && hours <= 720 ? Math.round(hours) : 12;
      const minLen = Number(b.security_password_min_length);
      updates['security.password_min_length'] = Number.isFinite(minLen) && minLen >= 8 && minLen <= 64 ? Math.round(minLen) : 10;
      updates['currency.primary'] = validate.text(b.currency_primary, { max: 8 }) || 'EGP';
    }
    settings.setMany(updates, ctx.user.id);
    audit.log(ctx.req, { action: 'settings.updated', entityType: 'platform_settings', meta: { keys: Object.keys(updates) } });
    return { status: 200, body: { settings: settings.all() } };
  }
});

def({
  method: 'GET',
  path: '/audit',
  tags: ['control'],
  summary: 'Audit log entries',
  auth: 'platform',
  permission: 'control.audit.view',
  query: ['action', 'actor', 'from', 'to', 'tenant_id', 'page', 'per_page'],
  handler: (ctx) => {
    const action = String(ctx.query.action || '');
    const actor = String(ctx.query.actor || '');
    const from = String(ctx.query.from || '');
    const to = String(ctx.query.to || '');
    const tenantId = ctx.query.tenant_id || null;
    const page = Math.max(1, Number(ctx.query.page || 1));
    const perPage = Math.min(200, Number(ctx.query.per_page || 50));
    const rows = audit.recent({
      action: action || null,
      actor,
      from,
      to,
      tenantId,
      limit: perPage,
      offset: (page - 1) * perPage
    });
    const total = audit.count({ action: action || null, actor, from, to, tenantId });
    return { status: 200, body: { data: rows, meta: { total, page, pages: Math.max(1, Math.ceil(total / perPage)) } } };
  }
});

// ── Saved filters ──────────────────────────────────────────────────────────
def({
  method: 'GET',
  path: '/filters',
  tags: ['filters'],
  summary: 'Saved named filters for the signed-in user and a resource',
  auth: 'session',
  query: ['resource'],
  handler: (ctx) => {
    const resource = String(ctx.query.resource || '').slice(0, 40);
    if (!resource) throw new ApiError(422, 'resource_required', 'resource is required', 'مطلوب تحديد القائمة');
    return { status: 200, body: { data: filters.list({ userId: ctx.user.id, resource }) } };
  }
});

def({
  method: 'POST',
  path: '/filters',
  tags: ['filters'],
  summary: 'Save the current filter state under a name (upserts by name)',
  auth: 'session',
  csrf: true,
  idempotent: true,
  body: { resource: 'string', name: 'string', query: 'object' },
  handler: (ctx) => {
    try {
      const saved = filters.save({
        userId: ctx.user.id,
        surface: ctx.surface,
        resource: String(ctx.body.resource || '').slice(0, 40),
        name: ctx.body.name,
        query: ctx.body.query
      });
      audit.log(ctx.req, { action: 'filter.saved', entityType: 'saved_filter', entityId: saved.id, meta: { resource: saved.resource, name: saved.name } });
      return { status: 201, body: { filter: saved } };
    } catch (err) {
      throw new ApiError(422, 'invalid_filter', err.message, 'فلتر غير صحيح');
    }
  }
});

def({
  method: 'DELETE',
  path: '/filters/:id',
  tags: ['filters'],
  summary: 'Delete one of your saved filters',
  auth: 'session',
  csrf: true,
  handler: (ctx) => {
    const ok = filters.remove({ id: ctx.params.id, userId: ctx.user.id });
    if (!ok) throw new ApiError(404, 'not_found', 'Filter not found', 'الفلتر مش موجود');
    audit.log(ctx.req, { action: 'filter.deleted', entityType: 'saved_filter', entityId: ctx.params.id });
    return { status: 200, body: { ok: true } };
  }
});

def({
  method: 'GET',
  path: '/profile',
  tags: ['control'],
  summary: 'The signed-in platform user profile',
  auth: 'platform',
  permission: 'control.dashboard.view',
  handler: (ctx) => {
    const user = db.get('SELECT id, email, full_name, title, phone, platform_role, locale, last_login_at FROM users WHERE id = ?', [
      ctx.user.id
    ]);
    return { status: 200, body: { user } };
  }
});

def({
  method: 'POST',
  path: '/profile',
  tags: ['control'],
  summary: 'Update the Founder profile (name, title, phone)',
  auth: 'platform',
  permission: 'control.dashboard.view',
  csrf: true,
  idempotent: true,
  body: { full_name: 'string', title: 'string', phone: 'string' },
  handler: (ctx) => {
    const fullName = validate.text(ctx.body.full_name, { min: 3, max: 120 });
    if (!fullName) throw new ApiError(422, 'invalid_name', 'Name is required', 'الاسم مطلوب');
    db.run('UPDATE users SET full_name = ?, title = ?, phone = ?, updated_at = ? WHERE id = ?', [
      fullName,
      validate.text(ctx.body.title, { max: 80 }) || 'Founder & Owner',
      validate.text(ctx.body.phone, { max: 40 }),
      new Date().toISOString(),
      ctx.user.id
    ]);
    audit.log(ctx.req, { action: 'profile.updated', entityType: 'user', entityId: ctx.user.id });
    return { status: 200, body: { ok: true } };
  }
});

def({
  method: 'POST',
  path: '/profile/password',
  tags: ['control'],
  summary: 'Change the signed-in user password (revokes other sessions)',
  auth: 'platform',
  permission: 'control.dashboard.view',
  csrf: true,
  body: { current_password: 'string', password: 'string', password_confirm: 'string' },
  handler: async (ctx) => {
    const user = db.get('SELECT * FROM users WHERE id = ?', [ctx.user.id]);
    const ok = await security.verifyPassword(String(ctx.body.current_password || ''), user.password_hash);
    if (!ok) throw new ApiError(401, 'invalid_password', 'Current password is incorrect', 'كلمة المرور الحالية غير صحيحة');
    const minLen = Number(settings.get('security.password_min_length', 10));
    const password = String(ctx.body.password || '');
    const problems = security.passwordProblems(password, { email: user.email, name: user.full_name, minLength: minLen });
    if (password !== String(ctx.body.password_confirm || '')) problems.unshift({ ar: 'كلمتا المرور غير متطابقتين', en: 'Passwords do not match' });
    if (problems.length) throw new ApiError(422, 'weak_password', problems[0].en, problems[0].ar);
    await auth.setPassword({ userId: user.id, password, minLength: minLen });
    require('../core/sessions').revokeAllForUser(user.id, 'control');
    audit.log(ctx.req, { action: 'profile.password_changed', entityType: 'user', entityId: user.id });
    return { status: 200, body: { ok: true } };
  }
});

// ── Tenant workspace ───────────────────────────────────────────────────────
def({
  method: 'GET',
  path: '/tenant',
  tags: ['tenant'],
  summary: 'Current workspace: tenant, branding, subscription, entitlements, members, notifications',
  auth: 'tenant',
  handler: (ctx) => {
    const tenantId = ctx.tenant.id;
    return {
      status: 200,
      body: {
        tenant: ctx.tenant,
        branding: tenantsService.branding(tenantId),
        subscription: subscriptions.currentForTenant(tenantId),
        entitlements: subscriptions.entitlements(tenantId),
        members: tenantsService.members(tenantId),
        notifications: notifications.forTenant(tenantId, 10)
      }
    };
  }
});

def({
  method: 'PUT',
  path: '/tenant/branding',
  tags: ['tenant'],
  summary: 'Update the workspace branding (always scoped to the session tenant)',
  auth: 'tenant',
  permission: 'app.company.manage',
  csrf: true,
  idempotent: true,
  body: { display_name: 'string', logo_url: 'string', color_primary: 'string', color_secondary: 'string', color_accent: 'string' },
  handler: (ctx) => {
    const ent = subscriptions.entitlements(ctx.tenant.id);
    if (ent.readOnly) throw new ApiError(409, 'subscription_inactive', 'Subscription inactive', 'الاشتراك مش نشط');
    // The tenant id is taken from the session only. A tenant_id in the body is ignored.
    const branding = tenantsService.updateBranding({ tenantId: ctx.tenant.id, data: ctx.body, actor: ctx.user, req: ctx.req });
    return { status: 200, body: { branding } };
  }
});

def({
  method: 'GET',
  path: '/tenant/users',
  tags: ['tenant'],
  summary: 'Workspace members',
  auth: 'tenant',
  permission: 'app.users.manage',
  handler: (ctx) => ({
    status: 200,
    body: {
      data: tenantsService.members(ctx.tenant.id),
      roles: require('../services/roles')
        .assignable(ctx.tenant.id, require('../services/modules').modulesFor(ctx.tenant.id))
        .map((row) => ({ key: row.key, name_ar: row.name_ar, name_en: row.name_en }))
    }
  })
});

def({
  method: 'POST',
  path: '/tenant/users',
  tags: ['tenant'],
  summary: 'Add a workspace user with a role and a setup link',
  auth: 'tenant',
  permission: 'app.users.manage',
  csrf: true,
  idempotent: true,
  body: { full_name: 'string', email: 'string', phone: 'string', role_key: 'string' },
  handler: (ctx) => {
    const ent = subscriptions.entitlements(ctx.tenant.id);
    if (ent.readOnly) throw new ApiError(409, 'subscription_inactive', 'Subscription inactive', 'الاشتراك مش نشط');
    // The plan's staff allowance, enforced where the member is created: this
    // screen gives the same refusal as the shipping staff screen and the
    // Founder's own tenant creation.
    try {
      require('../services/entitlements').assertWithin(ctx.tenant.id, 'users', 'مستخدم');
    } catch (err) {
      throw new ApiError(409, 'user_limit_reached', 'The user limit on this plan is reached', err.message);
    }
    const fullName = validate.text(ctx.body.full_name, { min: 3, max: 120 });
    const email = validate.isEmail(ctx.body.email) ? String(ctx.body.email).trim() : null;
    const role = db.get("SELECT * FROM roles WHERE key = ? AND scope = 'tenant'", [String(ctx.body.role_key || '')]);
    if (!fullName || !email || !role) throw new ApiError(422, 'validation_failed', 'Check the name, email and role', 'راجع الاسم والبريد والدور');
    if (db.get('SELECT 1 AS x FROM users WHERE email_normalized = ?', [email.toLowerCase()])) {
      throw new ApiError(409, 'email_taken', 'That email is already in use', 'البريد مستخدم بالفعل');
    }
    const now = new Date().toISOString();
    const userId = security.randomId('usr');
    db.tx(() => {
      db.run(
        `INSERT INTO users (id, email, email_normalized, phone, full_name, password_hash, status, is_platform, locale, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, 'pending', 0, ?, ?, ?)`,
        [userId, email, email.toLowerCase(), validate.normalizeEgyptPhone(ctx.body.phone), fullName, ctx.user.locale || 'ar', now, now]
      );
      db.run(
        `INSERT INTO tenant_members (id, tenant_id, user_id, role_key, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?)`,
        [security.randomId('mem'), ctx.tenant.id, userId, role.key, now, now]
      );
    });
    const created = tokens.create(userId, 'account_setup', { ttlHours: 72, createdBy: ctx.user.id });
    audit.log(ctx.req, {
      action: 'tenant.user_invited',
      entityType: 'user',
      entityId: userId,
      tenantId: ctx.tenant.id,
      meta: { role: role.key }
    });
    return { status: 201, body: { user_id: userId, setup_url: `${config.publicBaseUrl}/set-password?token=${created.token}` } };
  }
});

def({
  method: 'POST',
  path: '/tenant/users/:id/status',
  tags: ['tenant'],
  summary: 'Enable or disable a workspace user',
  auth: 'tenant',
  permission: 'app.users.manage',
  csrf: true,
  idempotent: true,
  body: { status: 'active | disabled' },
  handler: (ctx) => {
    const membership = db.get('SELECT * FROM tenant_members WHERE id = ? AND tenant_id = ?', [ctx.params.id, ctx.tenant.id]);
    if (!membership) throw new ApiError(404, 'not_found', 'User not in this tenant', 'المستخدم مش موجود في حسابك');
    if (membership.role_key === 'owner') throw new ApiError(409, 'owner_locked', 'The account owner cannot be disabled', 'مالك الحساب مش بيتوقف');
    const status = ctx.body.status === 'active' ? 'active' : 'disabled';
    // Switching a member back on raises the count the plan's ceiling is read
    // from, so the same refusal as the add-user screen applies here too.
    if (status === 'active' && membership.status !== 'active') {
      try {
        require('../services/entitlements').assertWithin(ctx.tenant.id, 'users', 'مستخدم');
      } catch (err) {
        throw new ApiError(409, 'user_limit_reached', 'The user limit on this plan is reached', err.message);
      }
    }
    db.run('UPDATE tenant_members SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [
      status,
      new Date().toISOString(),
      membership.id,
      ctx.tenant.id
    ]);
    audit.log(ctx.req, {
      action: 'tenant.user_status_changed',
      entityType: 'tenant_member',
      entityId: membership.id,
      tenantId: ctx.tenant.id,
      meta: { status }
    });
    return { status: 200, body: { ok: true, status } };
  }
});

def({
  method: 'GET',
  path: '/tenant/subscription',
  tags: ['tenant'],
  summary: 'Current subscription, entitlements and history',
  auth: 'tenant',
  permission: 'app.subscription.view',
  handler: (ctx) => ({
    status: 200,
    body: {
      subscription: subscriptions.currentForTenant(ctx.tenant.id),
      entitlements: subscriptions.entitlements(ctx.tenant.id),
      events: subscriptions.eventsFor(ctx.tenant.id, 20),
      // What the client himself can check: what came in against his account,
      // and what is still open on it. Both read from the same rows Control uses.
      billing: {
        paid: db.get("SELECT coalesce(sum(amount),0) AS s FROM payments WHERE tenant_id = ? AND status = 'confirmed'", [ctx.tenant.id]).s,
        owed: db.get("SELECT coalesce(sum(total),0) AS s FROM platform_invoices WHERE tenant_id = ? AND status IN ('open','overdue')", [ctx.tenant.id]).s,
        invoices: db.all(
          'SELECT number, total, status, issued_at, paid_at FROM platform_invoices WHERE tenant_id = ? ORDER BY issued_at DESC LIMIT 6',
          [ctx.tenant.id]
        )
      }
    }
  })
});

def({
  method: 'POST',
  path: '/tenant/subscription/change',
  tags: ['tenant'],
  summary: 'Ask for a plan change: records a request the Founder reviews; the plan does not move here',
  auth: 'tenant',
  permission: 'app.subscription.request',
  csrf: true,
  idempotent: true,
  body: { plan_code: 'string', note: 'string' },
  handler: (ctx) => {
    try {
      const change = billing.requestChangeByTenant({
        tenantId: ctx.tenant.id,
        toPlanCode: String(ctx.body.plan_code || ''),
        requestedBy: ctx.user ? ctx.user.id : null,
        note: ctx.body.note
      });
      audit.log(ctx.req, {
        action: 'plan_change.requested_by_tenant',
        entityType: 'plan_change',
        entityId: change.id,
        tenantId: ctx.tenant.id,
        meta: { kind: change.kind, to_plan: change.to_plan_id }
      });
      return { status: 200, body: { change, requested: true } };
    } catch (err) {
      throw new ApiError(409, 'plan_change_failed', err.message, 'تعذر تنفيذ تغيير الباقة');
    }
  }
});

def({
  method: 'POST',
  path: '/tenant/subscription/request',
  tags: ['tenant'],
  summary: 'Request a plan change (reaches the platform team, no automatic charge)',
  auth: 'tenant',
  permission: 'app.subscription.request',
  csrf: true,
  idempotent: true,
  body: { requested_plan: 'string', note: 'string' },
  handler: (ctx) => {
    const requested = plansService.getByCode(String(ctx.body.requested_plan || ''));
    const note = validate.text(ctx.body.note, { max: 1000 }) || '';
    audit.log(ctx.req, {
      action: 'tenant.plan_change_requested',
      entityType: 'tenant',
      entityId: ctx.tenant.id,
      tenantId: ctx.tenant.id,
      meta: { requested_plan: requested ? requested.code : null, note }
    });
    for (const u of db.all("SELECT id FROM users WHERE is_platform = 1 AND status = 'active'")) {
      notifications.notify({
        userId: u.id,
        tenantId: ctx.tenant.id,
        audience: 'platform',
        templateKey: 'tenant.activated',
        locale: 'ar',
        vars: { company: ctx.tenant.name, url: `${config.publicBaseUrl}/control/tenants/${ctx.tenant.id}` }
      });
    }
    return { status: 202, body: { ok: true } };
  }
});

def({
  method: 'GET',
  path: '/tenant/notifications',
  tags: ['tenant'],
  summary: 'Workspace notifications (marks the caller\'s in-app notifications as read)',
  auth: 'tenant',
  handler: (ctx) => {
    // Before the list is read, the trial check runs for this tenant: a trial that
    // is about to end, or has ended, has already put its notice in this list.
    try {
      require('../services/trialReminders').run();
    } catch (err) {
      ctx.log && ctx.log.warn && ctx.log.warn({ err }, 'trial reminders');
    }
    notifications.markAllRead(ctx.user.id);
    // The Founder's own notices live beside them, and opening this page is what
    // counts as reading them: the receipt is written before the list is built,
    // so the merchant sees them as read because they are.
    const noticesService = require('../services/notices');
    const unread = noticesService.unreadCount(ctx.tenant.id);
    if (unread) noticesService.markAllRead({ tenantId: ctx.tenant.id, userId: ctx.user.id });
    return {
      status: 200,
      body: { data: notifications.forTenant(ctx.tenant.id, 40), notices: noticesService.forTenant(ctx.tenant.id, 20), notices_unread: unread }
    };
  }
});

// ZENO Store (Phase 4) endpoints live in their own module to keep this table
// readable; they are registered here so routing and OpenAPI stay generated.
require('./storeEndpoints')({ def, ApiError, store, security, notifications, audit, config });

// The counter (POS) endpoints: same pattern, own module.
require('./posEndpoints')({ def, ApiError, pos: require('../services/pos'), rbac });


// ── Appearance & experience ────────────────────────────────────────────────
// The identity, the mode and the performance level belong to the person, not to
// a tenant, so they are saved on the account and read back on any device.
def({
  method: 'GET',
  path: '/me/appearance',
  tags: ['account'],
  summary: 'The identity, mode and performance level saved on this account',
  auth: 'any',
  handler: (ctx) => ({ status: 200, body: { appearance: require('../services/appearance').get(ctx.user.id) } })
});

def({
  method: 'POST',
  path: '/me/appearance',
  tags: ['account'],
  summary: 'Save the chosen identity, mode and performance level',
  auth: 'any',
  csrf: true,
  handler: (ctx) => ({ status: 200, body: { appearance: require('../services/appearance').save(ctx.user.id, ctx.body || {}) } })
});

// The company layer: the showcase's data and the one door a stranger may use.
require('./companyEndpoints')({ def, ApiError });

// The courier portal: a third principal with its own session surface.
require('./courierEndpoints')({ def, ApiError, couriers: require('../services/couriers'), sessions: require('../core/sessions') });

module.exports = { endpoints, ApiError };
