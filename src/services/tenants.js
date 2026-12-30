'use strict';
/**
 * Tenant management (§3, §5, §21).
 *
 * Every read/write here is scoped by a tenant id that comes from the
 * authenticated session. The Founder sees account metadata (identity, plan,
 * status, usage) but not tenant business data (§6).
 */
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const audit = require('../core/audit');
const subscriptions = require('./subscriptions');
const plans = require('./plans');
const notifications = require('./notifications');
const tokens = require('./tokens');
const settings = require('./settings');
const config = require('../config');

function list({ q = '', status = 'all', planCode = '', from = '', to = '', page = 1, perPage = 20 } = {}) {
  const params = [];
  let where = 'WHERE 1=1';
  if (status && status !== 'all') {
    where += ' AND t.status = ?';
    params.push(status);
  }
  if (planCode) {
    where += ' AND p.code = ?';
    params.push(planCode);
  }
  if (from) {
    where += ' AND t.created_at >= ?';
    params.push(`${from}T00:00:00.000Z`);
  }
  if (to) {
    where += ' AND t.created_at <= ?';
    params.push(`${to}T23:59:59.999Z`);
  }
  if (q) {
    where += ' AND (t.name LIKE ? OR t.slug LIKE ? OR u.email LIKE ? OR t.city LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const base = `FROM tenants t
      LEFT JOIN users u ON u.id = t.owner_user_id
      LEFT JOIN subscriptions s ON s.tenant_id = t.id AND s.created_at = (SELECT max(s2.created_at) FROM subscriptions s2 WHERE s2.tenant_id = t.id)
      LEFT JOIN plans p ON p.id = s.plan_id
      ${where}`;
  const total = db.get(`SELECT count(*) AS c ${base}`, params).c;
  const rows = db.all(
    `SELECT t.*, u.email AS owner_email, u.full_name AS owner_name, u.phone AS owner_phone, s.status AS sub_status, s.trial_ends_at, s.created_at AS sub_started_at,
            s.current_period_end, p.code AS plan_code, p.name_ar AS plan_name_ar, p.name_en AS plan_name_en, p.system AS plan_system
       ${base} ORDER BY t.created_at DESC LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );
  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

function get(id) {
  return db.get('SELECT * FROM tenants WHERE id = ?', [String(id || '')]);
}

function getBySlug(slug) {
  return db.get('SELECT * FROM tenants WHERE slug = ?', [String(slug || '')]);
}

function branding(tenantId) {
  return db.get('SELECT * FROM tenant_branding WHERE tenant_id = ?', [tenantId]);
}

function members(tenantId) {
  return db.all(
    `SELECT m.*, u.email, u.full_name, u.status AS user_status, u.last_login_at, r.name_ar AS role_name_ar, r.name_en AS role_name_en
       FROM tenant_members m JOIN users u ON u.id = m.user_id JOIN roles r ON r.key = m.role_key
      WHERE m.tenant_id = ? ORDER BY m.created_at`,
    [tenantId]
  );
}

function detail(id) {
  const tenant = get(id);
  if (!tenant) return null;
  const owner = tenant.owner_user_id ? db.get('SELECT id, email, full_name, phone, last_login_at FROM users WHERE id = ?', [tenant.owner_user_id]) : null;
  const sub = subscriptions.currentForTenant(tenant.id);
  return {
    tenant,
    owner,
    branding: branding(tenant.id),
    subscription: sub,
    events: subscriptions.eventsFor(tenant.id, 25),
    members: members(tenant.id),
    notifications: notifications.forTenant(tenant.id, 15),
    audit: audit.recent({ tenantId: tenant.id, limit: 25 }),
    entitlements: subscriptions.entitlements(tenant.id),
    registration: db.get('SELECT reference, created_at, business_activity FROM registration_requests WHERE tenant_id = ?', [tenant.id])
  };
}

/** Platform dashboard metrics, computed from the database (§3). */
function metrics() {
  // Seven statements, not twenty. Every count here used to be its own query, and
  // on this data layer a query holds the process until it returns, so Control's
  // home screen paid for the lot in a row. FILTER counts everything a table has
  // to say in one pass, and the database is faster at it than the loop was.
  const tenants = db.get(
    `SELECT count(*) AS total,
            count(*) FILTER (WHERE status = 'active') AS active,
            count(*) FILTER (WHERE status = 'suspended') AS suspended
       FROM tenants`
  );
  const orders = db.get(
    `SELECT count(*) AS orders,
            count(*) FILTER (WHERE status = 'delivered') AS delivered,
            coalesce(sum(total) FILTER (WHERE status <> 'cancelled'), 0) AS sales,
            count(DISTINCT tenant_id) AS tenants_with_orders
       FROM orders`
  );
  const products = db.get('SELECT count(*) AS c FROM products');
  const pending = db.get(
    "SELECT count(*) AS c FROM registration_requests WHERE status IN ('pending','info_requested')"
  );
  const soonCutoff = new Date(Date.now() + 7 * 86400_000).toISOString();
  const subs = db.get(
    `SELECT count(*) FILTER (WHERE status = 'active') AS active,
            count(*) FILTER (WHERE status = 'trial') AS trial,
            count(*) FILTER (WHERE status = 'expired') AS expired,
            count(*) FILTER (WHERE status = 'trial' AND trial_ends_at IS NOT NULL AND trial_ends_at <= ?) AS soon,
            count(*) FILTER (WHERE trial_started_at IS NOT NULL) AS trials_started,
            count(*) FILTER (WHERE trial_started_at IS NOT NULL AND status = 'active') AS trials_converted,
            coalesce(sum(price_amount) FILTER (WHERE status = 'active' AND billing_cycle = 'monthly'), 0) AS mrr,
            coalesce(sum(price_amount) FILTER (WHERE status = 'active' AND billing_cycle = 'annual'), 0) AS arr
       FROM subscriptions`,
    [soonCutoff]
  );
  const users = db.get(
    'SELECT count(*) AS total, count(*) FILTER (WHERE is_platform = 1) AS platform FROM users'
  );
  const planMix = db.all(
    `SELECT p.system, count(*) AS c FROM subscriptions s JOIN plans p ON p.id = s.plan_id
      WHERE s.status IN ('active','trial') GROUP BY p.system`
  );
  const started = Number(subs.trials_started || 0);
  return {
    // What the merchants actually did, summed over every tenant: the owner sees
    // the platform's real trade, not a sample of it.
    store: {
      orders: Number(orders.orders),
      delivered: Number(orders.delivered),
      sales: Number(orders.sales || 0),
      products: Number(products.c),
      tenantsWithOrders: Number(orders.tenants_with_orders)
    },
    tenantsTotal: Number(tenants.total),
    tenantsActive: Number(tenants.active),
    tenantsSuspended: Number(tenants.suspended),
    registrationsPending: Number(pending.c),
    subscriptionsActive: Number(subs.active),
    subscriptionsTrial: Number(subs.trial),
    subscriptionsExpired: Number(subs.expired),
    trialsExpiringSoon: Number(subs.soon),
    trialConversion: started ? Math.round((Number(subs.trials_converted) / started) * 100) : 0,
    mrr: Number(subs.mrr || 0),
    arr: Number(subs.arr || 0),
    users: Number(users.total),
    platformUsers: Number(users.platform),
    planMix,
    recentRegistrations: db.all('SELECT * FROM registration_requests ORDER BY created_at DESC LIMIT 5'),
    recentAudit: audit.recent({ limit: 8 }),
    systemHealth: {
      database: 'ok',
      migrations: db.get('SELECT count(*) AS c FROM schema_migrations').c,
      backups: 'manual (see docs/operations.md)',
      // What the boot-time module backfill last did. It is not allowed to stop
      // the boot, so this line is where a failed run is seen.
      moduleBackfill: settings.get('modules.backfill', null)
    }
  };
}

function setStatus({ tenantId, status, actor, req, note = null }) {
  const tenant = get(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  if (!['active', 'suspended', 'closed'].includes(status)) throw new Error('Invalid tenant status');
  const now = new Date().toISOString();
  db.run('UPDATE tenants SET status = ?, suspended_at = ?, updated_at = ? WHERE id = ?', [
    status,
    status === 'suspended' ? now : tenant.suspended_at,
    now,
    tenant.id
  ]);
  if (status === 'suspended') {
    db.run("UPDATE subscriptions SET status = 'suspended', updated_at = ? WHERE tenant_id = ? AND status IN ('trial','active')", [now, tenant.id]);
    notifications.notify({
      userId: tenant.owner_user_id,
      tenantId: tenant.id,
      templateKey: 'account.suspended',
      locale: 'ar',
      vars: { company: tenant.name }
    });
  } else if (status === 'active') {
    db.run("UPDATE subscriptions SET status = 'active', updated_at = ? WHERE tenant_id = ? AND status = 'suspended'", [now, tenant.id]);
    notifications.notify({
      userId: tenant.owner_user_id,
      tenantId: tenant.id,
      templateKey: 'account.reactivated',
      locale: 'ar',
      vars: { company: tenant.name }
    });
  }
  audit.log(req, { action: `tenant.${status}`, entityType: 'tenant', entityId: tenant.id, tenantId: tenant.id, meta: { note } });
  return get(tenant.id);
}

/** Founder creates a tenant directly, without a registration request (§3). */
async function createManual(input, { actor, req }) {
  const errors = {};
  const name = validate.text(input.company_name, { min: 2, max: 120 });
  const fullName = validate.text(input.full_name, { min: 3, max: 120 });
  const email = validate.isEmail(input.email) ? String(input.email).trim() : null;
  const phone = validate.normalizeEgyptPhone(input.phone);
  if (!name) errors.company_name = { ar: 'اسم الشركة مطلوب', en: 'Company name is required' };
  if (!fullName) errors.full_name = { ar: 'اسم المالك مطلوب', en: 'Owner name is required' };
  if (!email) errors.email = { ar: 'بريد غير صحيح', en: 'Invalid email' };
  if (!phone) errors.phone = { ar: 'رقم موبايل مصري غير صحيح', en: 'Invalid Egyptian mobile number' };
  if (email && db.get('SELECT 1 AS x FROM users WHERE email_normalized = ?', [email.toLowerCase()])) {
    errors.email = { ar: 'البريد مستخدم بالفعل', en: 'Email already in use' };
  }
  if (Object.keys(errors).length) return { ok: false, errors };

  const plan = (input.plan_code && plans.getByCode(input.plan_code)) || plans.defaultPlanForSystem(input.system || 'store');
  if (!plan) return { ok: false, errors: { system: { ar: 'اختر نظام صحيح', en: 'Choose a valid system' } } };

  let mode = input.trial_mode === 'trial' ? 'trial' : 'none';
  const billing = require('./billing');
  if (mode === 'trial') {
    const usage = billing.trialUsed({ phone, email });
    if (usage.used) mode = 'none'; // Founder-created accounts follow the same one-trial rule
  }
  const days = Number(input.trial_days || settings.get('trial.default_days', 7));
  const now = new Date().toISOString();
  const tenantId = security.randomId('tnt');
  const userId = security.randomId('usr');
  const slug = require('./registration').uniqueSlug(name);

  db.tx(() => {
    db.run(
      `INSERT INTO users (id, email, email_normalized, phone, full_name, password_hash, status, is_platform, locale, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, 'active', 0, 'ar', ?, ?)`,
      [userId, email, email.toLowerCase(), phone, fullName, now, now]
    );
    db.run(
      `INSERT INTO tenants (id, slug, name, status, business_activity, country, city, owner_user_id, access_url, created_at, activated_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        slug,
        name,
        validate.text(input.business_activity, { max: 120 }),
        validate.text(input.country, { max: 80 }) || 'مصر',
        validate.text(input.city, { max: 80 }),
        userId,
        `${config.publicBaseUrl}/${slug}/app`,
        now,
        now,
        now
      ]
    );
    // The plan's staff allowance, enforced where the member is created.
    require('./entitlements').assertWithin(tenantId, 'users', 'مستخدم');
    db.run(
      `INSERT INTO tenant_members (id, tenant_id, user_id, role_key, status, created_at, updated_at)
       VALUES (?, ?, ?, 'owner', 'active', ?, ?)`,
      [security.randomId('mem'), tenantId, userId, now, now]
    );
    db.run(
      `INSERT INTO tenant_branding (tenant_id, display_name, color_primary, color_secondary, color_accent, contact_email, contact_phone, updated_at)
       VALUES (?, ?, '#0F2A47', '#2563EB', '#3B82F6', ?, ?, ?)`,
      [tenantId, name, email, validate.displayPhone(phone), now]
    );
    subscriptions.createForTenant({ tenantId, plan, mode, trialDays: days, actorId: actor.id });
    if (mode === 'trial') billing.recordTrialClaim({ tenantId, phone, email, source: 'manual' });
  });

  const setup = tokens.create(userId, 'account_setup', { ttlHours: 72, createdBy: actor.id });
  audit.log(req, {
    action: 'tenant.created_manually',
    entityType: 'tenant',
    entityId: tenantId,
    tenantId,
    meta: { plan: plan.code, trial: mode === 'trial' ? days : 'none' }
  });
  return {
    ok: true,
    tenantId,
    userId,
    slug,
    setupUrl: `${config.publicBaseUrl}/set-password?token=${setup.token}`
  };
}

/** Tenant-scoped profile update: only the tenant's own branding is touched. */
function updateBranding({ tenantId, data, actor, req }) {
  const tenant = get(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  const current = branding(tenantId) || {};
  const displayName = validate.text(data.display_name, { min: 2, max: 120 }) || current.display_name || tenant.name;
  const primary = validate.hexColor(data.color_primary) || current.color_primary;
  const secondary = validate.hexColor(data.color_secondary) || current.color_secondary;
  const accent = validate.hexColor(data.color_accent) || current.color_accent;
  const logo = data.logo_url ? validate.url(data.logo_url) || validate.text(data.logo_url, { max: 300 }) : current.logo_url;
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO tenant_branding (tenant_id, display_name, logo_url, color_primary, color_secondary, color_accent,
       invoice_header, contact_email, contact_phone, address, updated_at, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET display_name = excluded.display_name, logo_url = excluded.logo_url,
       color_primary = excluded.color_primary, color_secondary = excluded.color_secondary, color_accent = excluded.color_accent,
       invoice_header = excluded.invoice_header, contact_email = excluded.contact_email, contact_phone = excluded.contact_phone,
       address = excluded.address, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [
      tenantId,
      displayName,
      logo,
      primary,
      secondary,
      accent,
      validate.text(data.invoice_header, { max: 200 }) || current.invoice_header,
      validate.text(data.contact_email, { max: 160 }) || current.contact_email,
      validate.text(data.contact_phone, { max: 40 }) || current.contact_phone,
      validate.text(data.address, { max: 200 }) || current.address,
      now,
      actor ? actor.id : null
    ]
  );
  db.run('UPDATE tenants SET name = ?, updated_at = ? WHERE id = ?', [displayName, now, tenantId]);
  audit.log(req, { action: 'tenant.branding_updated', entityType: 'tenant_branding', entityId: tenantId, tenantId });
  return branding(tenantId);
}

module.exports = {
  list,
  get,
  getBySlug,
  branding,
  members,
  detail,
  metrics,
  setStatus,
  createManual,
  updateBranding,
  forUser,
  setClientLink,
  resolveLink,
  invoicesForUser
};

/**
 * Every system one person holds.
 *
 * A customer can own more than one tenant, and the account page is the only
 * place that sees them together. The rows are scoped to the person's own active
 * memberships, so this can never reach a tenant they do not belong to.
 */
/**
 * The client files away his own system link.
 *
 * The platform does not hand the address over from the account page: the client
 * pastes the link he was given and it is stored against his own system, so he
 * can always find it. Only a member of that system can set it, and only an
 * http(s) address is kept.
 */
function setClientLink({ tenantId, userId, url }) {
  const tenant = get(tenantId);
  if (!tenant) return { ok: false, reason: 'not_found' };
  const owns = tenant.owner_user_id && String(tenant.owner_user_id) === String(userId);
  const member = owns
    ? null
    : db.get("SELECT 1 AS ok FROM tenant_members WHERE tenant_id = ? AND user_id = ? AND status = 'active'", [tenant.id, String(userId)]);
  if (!owns && !member) return { ok: false, reason: 'forbidden' };
  const clean = String(url || '').trim();
  if (clean && !/^https?:\/\/[^\s]{4,}$/i.test(clean)) return { ok: false, reason: 'invalid' };
  db.run('UPDATE tenants SET client_link = ?, updated_at = ? WHERE id = ?', [clean || null, new Date().toISOString(), tenant.id]);
  return { ok: true, link: clean };
}

/**
 * What a link the client was given actually is.
 *
 * The address decides which system it names: /<slug>/... or /s/<slug> is one
 * system and nothing else. Only what the link already tells the person holding
 * it comes back — the system's name, its plan and whether it is running — and
 * never anything about its data.
 */
function resolveLink(link) {
  const raw = String(link || '').trim();
  if (!raw) return { found: false, link: raw };
  let path;
  try {
    path = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).pathname;
  } catch (err) {
    return { found: false, link: raw };
  }
  const parts = path.split('/').filter(Boolean);
  const slug = (parts[0] === 's' ? parts[1] : parts[0]) || '';
  const tenant = slug ? getBySlug(String(slug).toLowerCase()) : null;
  if (!tenant) return { found: false, link: raw };
  const b = branding(tenant.id) || {};
  const row = db.get(
    `SELECT s.status AS sub_status, s.trial_ends_at, s.current_period_end,
            p.name_ar AS plan_name_ar, p.name_en AS plan_name_en
       FROM subscriptions s LEFT JOIN plans p ON p.id = s.plan_id
      WHERE s.tenant_id = ? ORDER BY s.created_at DESC LIMIT 1`,
    [tenant.id]
  );
  return {
    found: true,
    link: raw,
    slug: tenant.slug,
    name: b.display_name || tenant.name || tenant.slug,
    status: (row && row.sub_status) || 'none',
    planAr: (row && row.plan_name_ar) || '',
    planEn: (row && row.plan_name_en) || ''
  };
}

function forUser(userId) {
  return db.all(
    `SELECT t.id, t.name, t.slug, t.status, t.access_url, t.client_link, t.created_at,
            tm.role_key, b.logo_url, b.display_name,
            s.status AS sub_status, s.trial_ends_at, s.current_period_end,
            p.code AS plan_code, p.name_ar AS plan_name_ar, p.name_en AS plan_name_en, p.system AS plan_system
       FROM tenant_members tm
       JOIN tenants t ON t.id = tm.tenant_id
       LEFT JOIN tenant_branding b ON b.tenant_id = t.id
       LEFT JOIN subscriptions s ON s.tenant_id = t.id
            AND s.created_at = (SELECT max(s2.created_at) FROM subscriptions s2 WHERE s2.tenant_id = t.id)
       LEFT JOIN plans p ON p.id = s.plan_id
      WHERE tm.user_id = ? AND tm.status = 'active'
      ORDER BY t.created_at`,
    [String(userId)]
  );
}

/** The last few platform invoices across every system the person holds. */
function invoicesForUser(userId, limit = 5) {
  return db.all(
    `SELECT i.number, i.total, i.currency, i.status, i.issued_at, i.due_at, t.name AS tenant_name
       FROM platform_invoices i
       JOIN tenants t ON t.id = i.tenant_id
       JOIN tenant_members tm ON tm.tenant_id = i.tenant_id AND tm.user_id = ? AND tm.status = 'active'
      ORDER BY i.issued_at DESC
      LIMIT ?`,
    [String(userId), Number(limit) || 5]
  );
}
