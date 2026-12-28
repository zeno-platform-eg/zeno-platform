'use strict';
/**
 * A tenant's own database.
 *
 * Today a tenant runs on the shared database with row isolation. This is the
 * path off it: a tenant (or the Founder) connects a Supabase project, the
 * connection is verified with a real request before anything is accepted, and
 * the state is recorded honestly — including the failure reason when it fails.
 *
 * Two rules hold here:
 *   · a failed verification changes nothing about where the tenant runs
 *   · the service key is stored encrypted and is never returned to a page
 *
 * Schema creation and the data move are deliberately not in this file yet: they
 * need a Postgres driver the project does not carry, and they must be resumable
 * rather than a single switch. Until they exist, `provider` stays 'shared' and
 * the screens say so.
 */
const crypto = require('node:crypto');
const db = require('../db');
const security = require('../core/security');
const config = require('../config');
const audit = require('../core/audit');
const providers = require('./dbProviders');
const tenantSchema = require('./tenantSchema');

const SALT = 'zeno.tenant.db.v1';

function derivedKey() {
  return crypto.scryptSync(String(config.sessionSecret || 'zeno-dev-secret'), SALT, 32);
}

function encrypt(plain) {
  const value = String(plain || '');
  if (!value) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey(), iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${body.toString('base64url')}`;
}

function decrypt(stored) {
  const parts = String(stored || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey(), Buffer.from(parts[1], 'base64url'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
  } catch (err) {
    return null;
  }
}

/** A project URL has to be https, with no path, credentials or query. */
function parseUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch (err) {
    return { ok: false, reason: 'الرابط غير صالح' };
  }
  const localhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(localhost && url.protocol === 'http:')) {
    return { ok: false, reason: 'لازم يكون الرابط https' };
  }
  if (url.username || url.password) return { ok: false, reason: 'الرابط مش المفروض يحتوي على بيانات دخول' };
  if (url.pathname !== '/' && url.pathname !== '') return { ok: false, reason: 'الرابط لازم يكون أصل المشروع بدون مسار' };
  if (url.search || url.hash) return { ok: false, reason: 'الرابط لازم يكون بدون استعلام' };
  return { ok: true, origin: `${url.protocol}//${url.host}` };
}

function state(tenantId) {
  const row = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
  if (!row) return { tenant_id: tenantId, provider: 'shared', status: 'none', schema_version: 0 };
  return { ...row, key_cipher: undefined };
}

function ensureRow(tenantId, now) {
  const existing = db.get('SELECT tenant_id FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
  if (existing) return;
  db.run(
    `INSERT INTO tenant_databases (tenant_id, provider, status, created_at, updated_at)
     VALUES (?, 'shared', 'none', ?, ?)`,
    [tenantId, now, now]
  );
}

/** Save the project and its key. Nothing is switched; this only records them. */
function saveCredentials({ tenantId, projectUrl, serviceKey, connectionString = null, provider = 'supabase', actor = null, req = null }) {
  const adapter = providers.get(provider);
  if (!adapter) return { ok: false, reason: 'مزوّد غير معروف' };
  const parsed = parseUrl(projectUrl);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const key = String(serviceKey || '').trim();
  if (key.length < 20) return { ok: false, reason: 'المفتاح قصير جدًا' };
  const now = new Date().toISOString();
  ensureRow(tenantId, now);
  db.run(
    `UPDATE tenant_databases
        SET provider = ?, project_url = ?, key_cipher = ?, key_last4 = ?,
            conn_cipher = COALESCE(?, conn_cipher),
            status = 'pending', last_error = NULL, updated_at = ?, updated_by = ?
      WHERE tenant_id = ?`,
    [
      adapter.provider,
      parsed.origin,
      encrypt(key),
      key.slice(-4),
      connectionString ? encrypt(String(connectionString).trim()) : null,
      now,
      actor ? actor.id : null,
      tenantId
    ]
  );
  audit.log(req, { action: 'tenant.db.credentials_saved', entityType: 'tenant_database', entityId: tenantId, tenantId });
  return { ok: true, status: 'pending' };
}

/**
 * Verify the project answers with the stored key. A real request, not a guess:
 * the REST root answers 200 with a valid key and 401 with a wrong one. Nothing
 * about where the tenant runs changes here either way.
 */
async function verify({ tenantId, actor = null, req = null, fetchImpl = null }) {
  const row = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
  if (!row || !row.project_url || !row.key_cipher) return { ok: false, reason: 'لا يوجد مشروع محفوظ' };
  const key = decrypt(row.key_cipher);
  if (!key) return { ok: false, reason: 'المفتاح المحفوظ غير قابل للقراءة' };

  const adapter = providers.get(row.provider);
  if (!adapter) return { ok: false, reason: 'مزوّد غير معروف' };
  const doFetch = fetchImpl || globalThis.fetch;
  const now = new Date().toISOString();
  let ok = false;
  let reason = '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const result = await adapter.verify({
      projectUrl: row.project_url,
      key,
      fetchImpl: (url, options) => doFetch(url, { ...options, signal: controller.signal })
    });
    clearTimeout(timer);
    ok = result.ok === true;
    reason = result.reason || '';
  } catch (err) {
    reason = err && err.name === 'AbortError' ? 'انتهت مدة المحاولة بدون رد' : `تعذر الوصول للمشروع: ${err.message}`;
  }

  db.run(
    `UPDATE tenant_databases
        SET status = ?, last_checked_at = ?, last_error = ?, updated_at = ?, updated_by = ?
      WHERE tenant_id = ?`,
    [ok ? 'verified' : 'failed', now, ok ? null : reason, now, actor ? actor.id : null, tenantId]
  );
  audit.log(req, {
    action: ok ? 'tenant.db.verified' : 'tenant.db.verify_failed',
    entityType: 'tenant_database',
    entityId: tenantId,
    tenantId,
    meta: ok ? undefined : { reason }
  });
  return ok ? { ok: true } : { ok: false, reason };
}

module.exports = { state, saveCredentials, verify, parseUrl, encrypt, decrypt, randomId: () => security.randomId('tdb') };

/**
 * Create the schema inside the tenant's own project.
 *
 * Runs the generated baseline through the same planner and applier the tests
 * exercise, against a Postgres connection. It refuses to start unless the
 * connection was verified first, it refuses if there is no connection string,
 * it never drops anything, and a run that fails records where it stopped so the
 * next run continues instead of starting over.
 */
async function provision({ tenantId, actor = null, req = null, clientFactory = null }) {
  const row = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
  if (!row || !row.project_url) return { ok: false, reason: 'لا يوجد مشروع محفوظ' };
  if (row.status !== 'verified') return { ok: false, reason: 'لازم التحقق من الاتصال الأول' };
  const connectionString = decrypt(row.conn_cipher);
  if (!connectionString) return { ok: false, reason: 'مفيش سلسلة اتصال محفوظة، وبدونها مينفعش إنشاء الجداول' };

  const from = Number(row.schema_version || 0);
  const { steps, refused } = tenantSchema.plan({ from });
  if (refused.length) {
    return { ok: false, reason: 'الخطة تحتوي على أمر مدمّر — مرفوضة قبل التنفيذ' };
  }
  if (!steps.length) return { ok: true, applied: 0, alreadyCurrent: true, schemaVersion: from };

  let client = null;
  try {
    client = clientFactory
      ? clientFactory(connectionString)
      : new (require('pg').Client)({ connectionString, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
    if (client.connect) await client.connect();
  } catch (err) {
    const reason = `تعذر الاتصال بقاعدة البيانات: ${err.message}`;
    db.run('UPDATE tenant_databases SET status = ?, last_error = ?, last_checked_at = ?, updated_at = ? WHERE tenant_id = ?', [
      'failed', reason, new Date().toISOString(), new Date().toISOString(), tenantId
    ]);
    audit.log(req, { action: 'tenant.db.provision_failed', entityType: 'tenant_database', entityId: tenantId, tenantId, meta: { reason } });
    return { ok: false, reason };
  }

  const result = await tenantSchema.apply({
    client,
    from,
    onStep: ({ index }) => {
      db.run('UPDATE tenant_databases SET schema_version = ?, updated_at = ? WHERE tenant_id = ?', [
        index, new Date().toISOString(), tenantId
      ]);
    }
  });

  if (client.end) {
    try { await client.end(); } catch (err) { /* the schema result is what matters */ }
  }

  const now = new Date().toISOString();
  if (result.ok) {
    db.run('UPDATE tenant_databases SET schema_version = ?, last_error = NULL, last_checked_at = ?, updated_at = ?, updated_by = ? WHERE tenant_id = ?', [
      result.schemaVersion, now, now, actor ? actor.id : null, tenantId
    ]);
    audit.log(req, { action: 'tenant.db.provisioned', entityType: 'tenant_database', entityId: tenantId, tenantId, meta: { schema_version: result.schemaVersion } });
    return { ok: true, applied: result.applied, schemaVersion: result.schemaVersion };
  }

  db.run('UPDATE tenant_databases SET last_error = ?, last_checked_at = ?, updated_at = ? WHERE tenant_id = ?', [
    result.reason, now, now, tenantId
  ]);
  audit.log(req, { action: 'tenant.db.provision_failed', entityType: 'tenant_database', entityId: tenantId, tenantId, meta: { reason: result.reason, resumable_from: result.resumableFrom } });
  return { ok: false, reason: result.reason, resumableFrom: result.resumableFrom };
}

module.exports.provision = provision;
