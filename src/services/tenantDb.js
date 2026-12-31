'use strict';
/**
 * A tenant's own database, attached by the Founder from Control.
 *
 * The client never touches Supabase and never sees a key. The Founder signs up
 * to Supabase with the client's email, creates the project, and pastes that
 * project's URL, service key and connection string into this one panel. One
 * press does the whole thing: verify the project answers, create the merchant
 * schema inside it, copy the tenant's rows across in foreign-key order, count
 * them back, and only then switch the tenant onto it.
 *
 * Rules that hold here, in the order they can hurt:
 *   · nothing is switched until the rows are copied and counted — a half-moved
 *     tenant is worse than a tenant still on the shared database;
 *   · a failure changes nothing about where the tenant runs, and records the
 *     real reason so the screen can show it;
 *   · a project belongs to one tenant: a second tenant can never be pointed at a
 *     project that already holds somebody's orders;
 *   · the service key and the connection string are stored encrypted and are
 *     never returned to a page, a log or an audit row. The screen sees that a
 *     key is set, and its last four characters.
 */
const db = require('../db');
const security = require('../core/security');
const audit = require('../core/audit');
const secrets = require('../core/secrets');
const providers = require('./dbProviders');
const tenantSchema = require('./tenantSchema');
const router = require('../db/router');
const tableScope = require('../db/table-scope');
const supabase = require('./supabaseConnect');
const config = require('../config');

const encrypt = secrets.encrypt;
const decrypt = secrets.decrypt;

/**
 * The tables that hold one tenant's trading data, in the order we copy them.
 *
 * shipment_status_catalog is a lookup the project creates for itself, and
 * tenant_identity is the project's own row: the copy writes it from `tenants`
 * before it copies anything, so neither is read out of the platform database.
 */
function merchantTables() {
  return tableScope.TENANT.filter((name) => name !== 'shipment_status_catalog' && name !== 'tenant_identity');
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

function row(tenantId) {
  return db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
}

function parseJson(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch (err) {
    return null;
  }
}

/**
 * What the Control screen is allowed to know. Whitelisted on purpose: a column
 * added later cannot leak by accident, and no cipher ever leaves this function.
 */
function state(tenantId) {
  const found = row(tenantId);
  if (!found) {
    return {
      tenant_id: tenantId,
      provider: 'shared',
      status: 'none',
      schema_version: 0,
      where: 'shared',
      key_set: false,
      conn_set: false,
      oauth_configured: supabase.appStatus().configured,
      oauth_connected: false,
      oauth_projects: null
    };
  }
  return {
    tenant_id: found.tenant_id,
    provider: found.provider,
    project_url: found.project_url || null,
    key_set: secrets.isSet(found.key_cipher),
    key_last4: found.key_last4 || null,
    conn_set: secrets.isSet(found.conn_cipher),
    status: found.status,
    schema_version: Number(found.schema_version) || 0,
    last_checked_at: found.last_checked_at || null,
    last_error: found.last_error || null,
    updated_at: found.updated_at || null,
    attached_at: found.attached_at || null,
    copy_report: parseJson(found.copy_report),
    last_test: parseJson(found.last_test),
    // The one-click path: whether the platform's OAuth app is set up, whether
    // this tenant arrived through it, and the projects still waiting for a pick.
    oauth_configured: supabase.appStatus().configured,
    oauth_connected: secrets.isSet(found.oauth_refresh_cipher),
    oauth_expires_at: found.oauth_expires_at || null,
    supabase_ref: found.supabase_ref || null,
    supabase_org: found.supabase_org || null,
    supabase_region: found.supabase_region || null,
    oauth_projects: parseJson(found.oauth_projects),
    where: found.status === 'attached' ? 'own' : 'shared'
  };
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

/** Save the project, its key and its connection string. Nothing is switched. */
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

function pgClient(connectionString) {
  const { Client } = require('pg');
  // A project on this machine carries no certificate; a Supabase project
  // requires TLS.
  const local = /@(127\.0\.0\.1|localhost)[:/]/.test(String(connectionString || ''));
  return new Client({
    connectionString,
    ssl: local ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 15000,
    query_timeout: 60000
  });
}

function withTimeout(connectionString) {
  if (!connectionString) return connectionString;
  return /connect_timeout=/.test(connectionString)
    ? connectionString
    : `${connectionString}${connectionString.includes('?') ? '&' : '?'}connect_timeout=15`;
}

/** A real request to the project with the stored key. Nothing switches here. */
async function verify({ tenantId, actor = null, req = null, fetchImpl = null }) {
  const found = row(tenantId);
  if (!found || !found.project_url || !found.key_cipher) return { ok: false, reason: 'لا يوجد مشروع محفوظ' };
  const key = decrypt(found.key_cipher);
  if (!key) return { ok: false, reason: 'المفتاح المحفوظ غير قابل للقراءة' };
  const adapter = providers.get(found.provider);
  if (!adapter) return { ok: false, reason: 'مزوّد غير معروف' };
  const doFetch = fetchImpl || globalThis.fetch;
  const now = new Date().toISOString();
  let ok = false;
  let reason = '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const result = await adapter.verify({
      projectUrl: found.project_url,
      key,
      fetchImpl: (url, options) => doFetch(url, { ...options, signal: controller.signal })
    });
    clearTimeout(timer);
    ok = result.ok === true;
    reason = result.reason || '';
  } catch (err) {
    // A person reads this line, so a thrown fetch error is said in words he can
    // act on instead of the platform's own English text.
    const raw = String((err && err.message) || '');
    reason =
      err && err.name === 'AbortError'
        ? 'انتهت مدة المحاولة بدون رد — المشروع مش بيرد'
        : /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|network/i.test(raw)
          ? 'مفيش رد من العنوان ده — اتأكد من رابط المشروع'
          : `تعذر الوصول للمشروع: ${raw}`;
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

/**
 * Create the schema inside the tenant's own project.
 *
 * Runs the generated baseline through the same planner and applier the tests
 * exercise. It never drops anything, and a run that fails records where it
 * stopped so the next run continues instead of starting over.
 */
async function provision({ tenantId, actor = null, req = null, clientFactory = null }) {
  const found = row(tenantId);
  if (!found || !found.project_url) return { ok: false, reason: 'لا يوجد مشروع محفوظ' };
  // Verified first: attach() verifies the project before it provisions, and a
  // saved-but-unverified row must not be able to create anything.
  const allowed = ['verified', 'provisioned', 'attached'];
  if (!allowed.includes(found.status)) return { ok: false, reason: 'لازم التحقق من الاتصال الأول' };
  const connectionString = decrypt(found.conn_cipher);
  if (!connectionString) return { ok: false, reason: 'مفيش سلسلة اتصال محفوظة، وبدونها مينفعش إنشاء الجداول' };

  const from = Number(found.schema_version || 0);
  const { steps, refused } = tenantSchema.plan({ from });
  if (refused.length) return { ok: false, reason: 'الخطة تحتوي على أمر مدمّر — مرفوضة قبل التنفيذ' };
  if (!steps.length) return { ok: true, applied: 0, alreadyCurrent: true, schemaVersion: from };

  let client = null;
  try {
    client = clientFactory ? clientFactory(connectionString) : pgClient(withTimeout(connectionString));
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
      db.run('UPDATE tenant_databases SET schema_version = ?, updated_at = ? WHERE tenant_id = ?', [index, new Date().toISOString(), tenantId]);
    }
  });

  if (client.end) {
    try {
      await client.end();
    } catch (err) {
      /* the schema result is what matters */
    }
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

// ── Moving the rows, then the switch ──────────────────────────────────────

const COPY_CHUNK = 200;

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

async function targetColumns(client, table) {
  const res = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
    [table]
  );
  return res.rows.map((r) => r.column_name);
}

/** Tables ordered so that a table comes after the tables it points at. */
async function dependencyOrder(client, tables) {
  const present = new Set(tables);
  const res = await client.query(
    `SELECT DISTINCT src.relname AS table_name, ref.relname AS ref_name
       FROM pg_constraint c
       JOIN pg_class src ON src.oid = c.conrelid
       JOIN pg_class ref ON ref.oid = c.confrelid
      WHERE c.contype = 'f' AND src.relname = ANY($1) AND ref.relname = ANY($1)`,
    [tables]
  );
  const deps = new Map(tables.map((t) => [t, new Set()]));
  for (const r of res.rows) {
    if (r.table_name !== r.ref_name) deps.get(r.table_name).add(r.ref_name);
  }
  const ordered = [];
  const seen = new Set();
  let guard = 0;
  while (ordered.length < tables.length && guard < tables.length * tables.length + 10) {
    guard += 1;
    for (const table of tables) {
      if (seen.has(table)) continue;
      const waiting = [...deps.get(table)].filter((dep) => present.has(dep) && !seen.has(dep));
      if (waiting.length === 0) {
        ordered.push(table);
        seen.add(table);
      }
    }
  }
  for (const table of tables) if (!seen.has(table)) ordered.push(table);
  return ordered;
}

/** The rows of one merchant table that belong to this tenant, from the shared database. */
function sharedRowsFor(table, tenantId) {
  if (table === 'shipment_status_catalog') return db.sharedAll('SELECT * FROM shipment_status_catalog');
  if (table === 'cart_items') {
    return db.sharedAll('SELECT ci.* FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE c.tenant_id = ?', [tenantId]);
  }
  return db.sharedAll(`SELECT * FROM ${quoteIdent(table)} WHERE tenant_id = ?`, [tenantId]);
}

async function insertRows(client, table, columns, rows) {
  if (!rows.length) return 0;
  let inserted = 0;
  for (let start = 0; start < rows.length; start += COPY_CHUNK) {
    const chunk = rows.slice(start, start + COPY_CHUNK);
    const values = [];
    const tuples = chunk.map((row) => {
      const placeholders = columns.map((column) => {
        values.push(row[column] === undefined ? null : row[column]);
        return `$${values.length}`;
      });
      return `(${placeholders.join(', ')})`;
    });
    const sql = `INSERT INTO ${quoteIdent(table)} (${columns.map(quoteIdent).join(', ')})
                 VALUES ${tuples.join(', ')} ON CONFLICT DO NOTHING`;
    const res = await client.query(sql, values);
    inserted += res.rowCount || 0;
  }
  return inserted;
}

/**
 * Copy the tenant's rows into his own project and count them back.
 *
 * The shared copy is left exactly as it is: if the copy fails half way, nothing
 * about where he runs has changed, and running it again picks up what is
 * missing instead of duplicating what landed.
 */
async function copyTenantData({ tenantId, client }) {
  const startedAt = new Date().toISOString();
  const identity = db.get('SELECT id, slug, name, created_at FROM tenants WHERE id = ?', [tenantId]);
  if (!identity) return { ok: false, reason: 'العميل مش موجود' };

  const present = await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`);
  const ownTables = new Set(present.rows.map((r) => r.table_name));
  if (!ownTables.has('tenant_identity')) return { ok: false, reason: 'المشروع مفيهوش مخطط ZENO — أنشئ الجداول الأول' };

  await client.query(
    `INSERT INTO tenant_identity (id, slug, name, created_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name`,
    [identity.id, identity.slug, identity.name, identity.created_at]
  );

  const wanted = merchantTables().filter((table) => ownTables.has(table));
  const missingTables = merchantTables().filter((table) => !ownTables.has(table));
  const order = await dependencyOrder(client, wanted);
  const report = { started_at: startedAt, tables: [], total: 0, copied: 0, missing_tables: missingTables, mismatches: [] };

  for (const table of order) {
    const rows = sharedRowsFor(table, tenantId);
    const columns = (await targetColumns(client, table)).filter((column) => rows.length === 0 || column in rows[0]);
    let copied = 0;
    if (rows.length) copied = await insertRows(client, table, columns, rows);
    const check = await client.query(`SELECT count(*)::int AS n FROM ${quoteIdent(table)}`);
    const wholeTable = table === 'shipment_status_catalog' || table === 'cart_items';
    const ownCount = wholeTable
      ? check.rows[0].n
      : (await client.query(`SELECT count(*)::int AS n FROM ${quoteIdent(table)} WHERE tenant_id = $1`, [tenantId])).rows[0].n;
    const ok = ownCount >= rows.length;
    report.tables.push({ table, shared: rows.length, copied, own: ownCount, ok });
    report.total += rows.length;
    report.copied += copied;
    if (!ok) report.mismatches.push({ table, shared: rows.length, own: ownCount });
  }
  report.finished_at = new Date().toISOString();
  return {
    ok: report.mismatches.length === 0,
    report,
    reason: report.mismatches.length ? 'عدد الصفوف في المشروع أقل من المتوقع' : null
  };
}

/**
 * The credential the app will actually use, tested with a real connection.
 *
 * verify() proves the project answers the REST key, and the copy proves the
 * Postgres login worked at the moment of the move. Neither proves the login
 * still works when the switch is thrown, and a role whose password drifts
 * afterwards leaves a row that says `attached` and a desk that answers 500.
 * So the switch waits for one real round-trip through the stored connection.
 */
async function checkConnection({ tenantId }) {
  const found = row(tenantId);
  const connectionString = found ? decrypt(found.conn_cipher) : null;
  if (!connectionString) return { ok: false, reason: 'مفيش سلسلة اتصال محفوظة' };
  let client = null;
  try {
    client = pgClient(withTimeout(connectionString));
    await client.connect();
    const res = await client.query('SELECT 1 AS ok');
    return { ok: !!(res && res.rows && res.rows.length) };
  } catch (err) {
    return { ok: false, reason: err.message };
  } finally {
    if (client && client.end) {
      try {
        await client.end();
      } catch (_) {
        /* already gone */
      }
    }
  }
}

/**
 * A connection that fails at request time is a fact about the tenant, not only
 * a line in the log. It is written on the row, where Control shows it, and
 * throttled so a desk full of failing pages writes one sentence, not a
 * thousand. The status is left alone on purpose: `attached` is where he lives,
 * and a status that flipped to something else would let attach() run its copy
 * over a live tenant again.
 */
function noteConnectionFailure({ tenantId, reason }) {
  try {
    const found = db.get('SELECT last_error, last_checked_at FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
    if (!found) return;
    const now = Date.now();
    const last = found.last_checked_at ? Date.parse(found.last_checked_at) : 0;
    if (found.last_error === reason && now - last < 60000) return;
    const iso = new Date(now).toISOString();
    db.run('UPDATE tenant_databases SET last_error = ?, last_checked_at = ?, updated_at = ? WHERE tenant_id = ?', [
      reason,
      iso,
      iso,
      tenantId
    ]);
  } catch (err) {
    console.error('tenant connection note failed', err.message);
  }
}

/** A connection that works again clears the connection error it left behind. */
function noteConnectionOk({ tenantId }) {
  try {
    const found = db.get('SELECT last_error FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
    if (!found || !found.last_error) return;
    if (!/postgres connection failed|password authentication/.test(String(found.last_error))) return;
    const iso = new Date().toISOString();
    db.run('UPDATE tenant_databases SET last_error = NULL, last_checked_at = ?, updated_at = ? WHERE tenant_id = ?', [iso, iso, tenantId]);
  } catch (err) {
    console.error('tenant connection clear failed', err.message);
  }
}

/**
 * The one button: verify, create the schema, copy the rows, count them, switch.
 *
 * Every step is safe to run twice, and the switch is the last thing that
 * happens. A run that dies at any point leaves the tenant exactly where he was,
 * with the reason recorded.
 */
async function attach({ tenantId, actor = null, req = null, clientFactory = null }) {
  const found = row(tenantId);
  if (!found) return { ok: false, reason: 'مفيش مشروع محفوظ للعميل ده' };
  if (!found.project_url || !found.key_cipher) return { ok: false, reason: 'المشروع أو المفتاح مش محفوظين' };
  if (found.status === 'attached') return { ok: true, already: true, report: parseJson(found.copy_report) };
  if (!decrypt(found.conn_cipher)) return { ok: false, reason: 'مفيش سلسلة اتصال محفوظة، وبدونها مينفعش النقل' };

  const taken = db.get('SELECT tenant_id FROM tenant_databases WHERE project_url = ? AND tenant_id <> ? AND status = ?', [
    found.project_url,
    tenantId,
    'attached'
  ]);
  if (taken) return { ok: false, reason: 'المشروع ده مربوط بعميل تاني. مشروع واحد لعميل واحد.' };

  const steps = [];

  // 1. The project answers with this key.
  const verified = await verify({ tenantId, actor, req });
  if (!verified.ok) {
    return { ok: false, failed: 'verify', reason: `المشروع ما ردّش بالمفتاح ده: ${verified.reason}`, steps };
  }
  steps.push({ step: 'verify', ok: true, detail: found.project_url });

  // 2. The schema is in the project.
  db.run("UPDATE tenant_databases SET status = 'verified', updated_at = ? WHERE tenant_id = ?", [new Date().toISOString(), tenantId]);
  const provisioned = await provision({ tenantId, actor, req, clientFactory });
  if (!provisioned.ok) {
    return { ok: false, failed: 'schema', reason: provisioned.reason, steps };
  }
  steps.push({ step: 'schema', ok: true, detail: `v${provisioned.schemaVersion}` });
  db.run("UPDATE tenant_databases SET status = 'provisioned', updated_at = ? WHERE tenant_id = ?", [new Date().toISOString(), tenantId]);

  // 3. The rows move, and are counted back.
  const connectionString = decrypt(row(tenantId).conn_cipher);
  let client = null;
  try {
    client = clientFactory ? clientFactory(connectionString) : pgClient(withTimeout(connectionString));
    if (client.connect) await client.connect();
    const copied = await copyTenantData({ tenantId, client });
    if (!copied.ok) {
      const reason = copied.reason || 'النقل فشل';
      db.run('UPDATE tenant_databases SET last_error = ?, copy_report = ?, updated_at = ? WHERE tenant_id = ?', [
        reason,
        JSON.stringify(copied.report || {}),
        new Date().toISOString(),
        tenantId
      ]);
      audit.log(req, { action: 'tenant.db.copy_failed', entityType: 'tenant_database', entityId: tenantId, tenantId, meta: { reason } });
      return { ok: false, failed: 'copy', reason, report: copied.report, steps };
    }
    steps.push({ step: 'copy', ok: true, detail: `${copied.report.copied}/${copied.report.total}` });

    // 3b. The credential works right now, not just at copy time. Skipped only
    // when a caller injects its own client: that caller is asserting the copy,
    // not the login, and a fake client cannot answer a login for us.
    if (!clientFactory) {
      const live = await checkConnection({ tenantId });
      if (!live.ok) {
        const reason = `الاتصال بقاعدة المشروع فشل بعد النقل: ${live.reason}`;
        const iso = new Date().toISOString();
        db.run('UPDATE tenant_databases SET last_error = ?, last_checked_at = ?, copy_report = ?, updated_at = ? WHERE tenant_id = ?', [
          reason,
          iso,
          JSON.stringify(copied.report),
          iso,
          tenantId
        ]);
        audit.log(req, {
          action: 'tenant.db.connection_failed',
          entityType: 'tenant_database',
          entityId: tenantId,
          tenantId,
          outcome: 'failed',
          meta: { reason }
        });
        return { ok: false, failed: 'connection', reason, report: copied.report, steps };
      }
      steps.push({ step: 'connection', ok: true, detail: 'SELECT 1' });
    }

    // 4. The switch, and only now.
    const now = new Date().toISOString();
    db.run(
      `UPDATE tenant_databases
          SET status = 'attached', attached_at = ?, copy_report = ?, last_error = NULL, last_checked_at = ?, updated_at = ?, updated_by = ?
        WHERE tenant_id = ?`,
      [now, JSON.stringify(copied.report), now, now, actor ? actor.id : null, tenantId]
    );
    router.invalidate(tenantId);
    audit.log(req, {
      action: 'tenant.db.attached',
      entityType: 'tenant_database',
      entityId: tenantId,
      tenantId,
      meta: { rows: copied.report.copied, tables: copied.report.tables.length }
    });
    steps.push({ step: 'attach', ok: true, detail: 'attached' });
    return { ok: true, attached: true, report: copied.report, schemaVersion: provisioned.schemaVersion, steps };
  } catch (err) {
    const reason = `تعذر النقل: ${err.message}`;
    db.run('UPDATE tenant_databases SET last_error = ?, updated_at = ? WHERE tenant_id = ?', [reason, new Date().toISOString(), tenantId]);
    audit.log(req, { action: 'tenant.db.copy_failed', entityType: 'tenant_database', entityId: tenantId, tenantId, meta: { reason } });
    return { ok: false, failed: 'copy', reason, steps };
  } finally {
    if (client && client.end) {
      try {
        await client.end();
      } catch (err) {
        /* the copy result is what matters */
      }
    }
  }
}

/**
 * «اختبار الاتصال»: the truth about the saved connection, in steps.
 *
 * It talks to the project the way the platform will talk to it when the tenant
 * runs there: the REST root with the stored key, then a real Postgres
 * connection, then the schema it expects to find.
 */
async function testConnection({ tenantId, actor = null, req = null }) {
  const found = row(tenantId);
  if (!found) return { ok: false, steps: [], reason: 'مفيش مشروع محفوظ' };
  const steps = [];
  const key = decrypt(found.key_cipher);
  const connectionString = decrypt(found.conn_cipher);

  if (found.project_url && key) {
    try {
      const provider = providers.get(found.provider) || providers.get('supabase');
      const result = await provider.verify({ projectUrl: found.project_url, key, fetchImpl: globalThis.fetch });
      steps.push({ key: 'rest', ok: result.ok === true, detail: result.ok ? found.project_url : result.reason });
    } catch (err) {
      steps.push({ key: 'rest', ok: false, detail: err.message });
    }
  }

  if (connectionString) {
    let client = null;
    try {
      client = pgClient(withTimeout(connectionString));
      await client.connect();
      await client.query('select 1');
      const tables = await client.query(
        `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)`,
        [[...merchantTables(), 'tenant_identity', 'shipment_status_catalog']]
      );
      steps.push({ key: 'postgres', ok: true, detail: `اتصال ناجح · ${tables.rows[0].n} جدول من مخطط ZENO` });
    } catch (err) {
      steps.push({ key: 'postgres', ok: false, detail: err.message });
    } finally {
      if (client && client.end) {
        try {
          await client.end();
        } catch (err) {
          /* the result is what matters */
        }
      }
    }
  }

  if (!steps.length) return { ok: false, steps, reason: 'مفيش مشروع أو مفتاح أو سلسلة اتصال تختبرها' };
  const ok = steps.every((step) => step.ok);
  const result = {
    ok,
    at: new Date().toISOString(),
    steps,
    reason: ok ? null : (steps.find((step) => !step.ok) || {}).detail || 'الاختبار فشل'
  };
  db.run('UPDATE tenant_databases SET last_test = ?, last_checked_at = ?, updated_at = ? WHERE tenant_id = ?', [
    JSON.stringify(result),
    result.at,
    result.at,
    tenantId
  ]);
  audit.log(req, {
    action: ok ? 'tenant.db.test_ok' : 'tenant.db.test_failed',
    entityType: 'tenant_database',
    entityId: tenantId,
    tenantId,
    meta: ok ? undefined : { reason: result.reason }
  });
  return result;
}

// ── The one-click connect: Supabase's OAuth, then the same attach ────────
//
// The manual path above needs three values the Founder has to find and paste.
// This path derives the same three values from a grant he gives once:
//
//   press «ربط Supabase» → Supabase asks him to approve ZENO → he picks the
//   project he made for this client → we read that project's key, create our
//   own role inside it, build the connection string, and run attach() exactly
//   as the manual path does.
//
// What protects the callback is the state row: one row per attempt, single use,
// ten minutes old at most, and bound to the tenant and the person (and the
// session) that started it. A callback carrying somebody else's state is
// refused outright — never redirected into the right tenant.

const OAUTH_STATE_MINUTES = 10;

function oauthRedirectUri() {
  return `${String(config.publicBaseUrl || '').replace(/\/+$/, '')}/control/supabase/callback`;
}

/**
 * «ربط Supabase»: make the state, remember it, and send him to Supabase.
 *
 * Nothing about the tenant changes here. The row records who asked, for whom,
 * from which session, and with which PKCE verifier, so the callback can prove
 * it is the same attempt coming back.
 */
function startOAuth({ tenantId = null, registrationId = null, actor = null, sessionId = null, req = null }) {
  const appNow = supabase.app();
  if (!appNow) {
    return {
      ok: false,
      reason: 'تطبيق Supabase OAuth مش متظبط في إعدادات المنصة — الزق معرّف التطبيق وسره هناك مرة واحدة'
    };
  }
  const registration = registrationId
    ? db.get('SELECT id, company_name, status FROM registration_requests WHERE id = ?', [registrationId])
    : null;
  if (registrationId && !registration) return { ok: false, reason: 'الطلب مش موجود' };
  if (registrationId && !['pending', 'info_requested'].includes(registration.status)) {
    return { ok: false, reason: 'الطلب ده اتقرر فيه خلاص' };
  }
  if (!registrationId) {
    const tenant = db.get('SELECT id, name FROM tenants WHERE id = ?', [tenantId]);
    if (!tenant) return { ok: false, reason: 'العميل مش موجود' };
  }

  const now = new Date();
  const state = security.randomToken(32);
  const { verifier, challenge } = supabase.pkce();
  const expiresAt = new Date(now.getTime() + OAUTH_STATE_MINUTES * 60 * 1000).toISOString();
  const redirectUri = oauthRedirectUri();

  db.run(
    `INSERT INTO supabase_oauth_states (state, tenant_id, registration_id, user_id, session_id, code_verifier, redirect_uri, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [state, registrationId ? null : tenantId, registrationId || null, actor ? actor.id : null, sessionId, verifier, redirectUri, now.toISOString(), expiresAt]
  );
  audit.log(req, {
    action: registrationId ? 'registration.db.oauth_started' : 'tenant.db.oauth_started',
    entityType: registrationId ? 'registration_request' : 'tenant_database',
    entityId: registrationId || tenantId,
    tenantId: registrationId ? null : tenantId,
    meta: { expires_at: expiresAt }
  });

  return {
    ok: true,
    url: supabase.authorizeUrl({ clientId: appNow.clientId, redirectUri, state, codeChallenge: challenge }),
    expires_at: expiresAt
  };
}

/** A token that is still good, refreshed when it is not. */
async function accessTokenFor({ tenantId, fetchImpl = null }) {
  const found = row(tenantId);
  if (!found) return { ok: false, reason: 'مفيش مشروع مربوط للعميل ده' };
  const access = decrypt(found.oauth_access_cipher);
  const refresh = decrypt(found.oauth_refresh_cipher);
  const expiresAt = found.oauth_expires_at ? new Date(found.oauth_expires_at).getTime() : 0;
  const soon = Date.now() + 60 * 1000;
  if (access && expiresAt > soon) return { ok: true, accessToken: access };
  if (!refresh) return { ok: false, reason: 'التصريح انتهى — ابدأ الربط من جديد' };
  const refreshed = await supabase.refreshAccess({ refreshToken: refresh, fetchImpl });
  if (!refreshed.ok) return { ok: false, reason: refreshed.reason };
  const now = new Date();
  db.run(
    `UPDATE tenant_databases
        SET oauth_access_cipher = ?, oauth_refresh_cipher = ?, oauth_expires_at = ?, updated_at = ?
      WHERE tenant_id = ?`,
    [
      encrypt(refreshed.accessToken),
      encrypt(refreshed.refreshToken || refresh),
      new Date(now.getTime() + refreshed.expiresIn * 1000).toISOString(),
      now.toISOString(),
      tenantId
    ]
  );
  return { ok: true, accessToken: refreshed.accessToken };
}

/**
 * The callback: prove the state, trade the code, and pick up the projects.
 *
 * Every refusal names what was wrong, in the voice the rest of this screen
 * uses, and leaves the tenant exactly where he was.
 */
async function finishOAuth({ state, code = null, error = null, actor = null, sessionId = null, req = null, fetchImpl = null }) {
  const cleanState = String(state || '').trim();
  if (!cleanState) return { ok: false, reason: 'الطلب وصل من Supabase بدون حالة ربط — ابدأ الربط من صفحة العميل' };

  const found = db.get('SELECT * FROM supabase_oauth_states WHERE state = ?', [cleanState]);
  if (!found) return { ok: false, reason: 'حالة الربط دي مش معروفة — ابدأ الربط من صفحة العميل' };

  const now = new Date().toISOString();
  if (found.used_at) {
    return { ok: false, tenant_id: found.tenant_id, reason: 'حالة الربط دي استُخدمت قبل كده — ابدأ الربط من جديد' };
  }
  if (String(found.expires_at) <= now) {
    return { ok: false, tenant_id: found.tenant_id, reason: 'حالة الربط انتهت صلاحيتها — ابدأ الربط من جديد' };
  }
  if (!actor || !found.user_id || String(actor.id) !== String(found.user_id)) {
    return { ok: false, tenant_id: null, reason: 'اللي رجع من Supabase مش اللي بدأ الربط — مرفوض' };
  }
  if (found.session_id && String(found.session_id) !== String(sessionId || '')) {
    return { ok: false, tenant_id: null, reason: 'الرجوع من Supabase جاء على جلسة تانية غير اللي بدأت الربط — مرفوض' };
  }

  // Single use, claimed before anything else happens with it.
  db.run('UPDATE supabase_oauth_states SET used_at = ?, used_session = ? WHERE state = ? AND used_at IS NULL', [
    now,
    sessionId,
    cleanState
  ]);
  const claimed = db.get('SELECT used_at, used_session FROM supabase_oauth_states WHERE state = ?', [cleanState]);
  if (!claimed || claimed.used_at !== now || String(claimed.used_session || '') !== String(sessionId || '')) {
    return { ok: false, tenant_id: found.tenant_id, reason: 'حالة الربط دي اتستخدمت للتوّ — مرفوض' };
  }

  if (found.registration_id) {
    return finishRegistrationOAuth({ found, code, error, actor, req, fetchImpl });
  }

  if (error) {
    const reason = String(error) === 'access_denied' ? 'إنت رفضت الوصول للتطبيق على Supabase' : 'Supabase رجّع خطأ أثناء الربط';
    db.run('UPDATE supabase_oauth_states SET failed_reason = ? WHERE state = ?', [String(error).slice(0, 120), cleanState]);
    audit.log(req, { action: 'tenant.db.oauth_refused', entityType: 'tenant_database', entityId: found.tenant_id, tenantId: found.tenant_id, meta: { error: String(error).slice(0, 120) } });
    return { ok: false, tenant_id: found.tenant_id, reason };
  }
  if (!code) return { ok: false, tenant_id: found.tenant_id, reason: 'Supabase رجّع من غير كود تصريح — ابدأ الربط من جديد' };

  const exchanged = await supabase.exchangeCode({
    code,
    codeVerifier: found.code_verifier,
    redirectUri: found.redirect_uri,
    fetchImpl
  });
  if (!exchanged.ok) {
    db.run('UPDATE supabase_oauth_states SET failed_reason = ? WHERE state = ?', [exchanged.reason.slice(0, 200), cleanState]);
    audit.log(req, { action: 'tenant.db.oauth_token_failed', entityType: 'tenant_database', entityId: found.tenant_id, tenantId: found.tenant_id, meta: { reason: exchanged.reason } });
    return { ok: false, tenant_id: found.tenant_id, reason: exchanged.reason };
  }

  ensureRow(found.tenant_id, now);
  db.run(
    `UPDATE tenant_databases
        SET oauth_access_cipher = ?, oauth_refresh_cipher = ?, oauth_expires_at = ?, oauth_scope = ?, updated_at = ?
      WHERE tenant_id = ?`,
    [
      encrypt(exchanged.accessToken),
      exchanged.refreshToken ? encrypt(exchanged.refreshToken) : null,
      new Date(Date.now() + exchanged.expiresIn * 1000).toISOString(),
      exchanged.scope || null,
      now,
      found.tenant_id
    ]
  );
  audit.log(req, { action: 'tenant.db.oauth_authorized', entityType: 'tenant_database', entityId: found.tenant_id, tenantId: found.tenant_id });

  const listed = await supabase.listProjects(exchanged.accessToken, fetchImpl);
  if (!listed.ok) return { ok: false, tenant_id: found.tenant_id, reason: listed.reason };
  const projects = listed.projects.filter((project) => project.ref);
  if (!projects.length) {
    return {
      ok: false,
      tenant_id: found.tenant_id,
      reason: 'التطبيق مش شايف أي مشروع — اتأكد إنك اخترت مشروع العميل في شاشة الموافقة'
    };
  }
  if (projects.length === 1) {
    const done = await completeOAuthProject({
      tenantId: found.tenant_id,
      ref: projects[0].ref,
      actor,
      req,
      fetchImpl,
      project: projects[0]
    });
    return { ...done, tenant_id: found.tenant_id, needs_choice: false };
  }

  db.run('UPDATE tenant_databases SET oauth_projects = ?, updated_at = ? WHERE tenant_id = ?', [
    JSON.stringify(projects.map((project) => ({ ref: project.ref, name: project.name, region: project.region, org: project.organization_slug }))),
    now,
    found.tenant_id
  ]);
  return {
    ok: true,
    tenant_id: found.tenant_id,
    needs_choice: true,
    projects: projects.map((project) => ({ ref: project.ref, name: project.name, region: project.region, org: project.organization_slug }))
  };
}

/**
 * «أكمل الربط»: derive the project's values, then run the same attach.
 *
 * The three values the manual path asks a person to paste are read from the
 * project instead: its URL from its ref, its service key from its keys, and a
 * connection string for a role ZENO creates inside it. Then attach() verifies,
 * provisions, copies, counts and switches — the identical sequence.
 */
// ── Linking a project to a request, before the tenant exists ────────────────
//
// The same consent and the same project list, aimed at the request instead of a
// tenant. Nothing is copied and nothing is switched here: the credentials wait
// on the request until approval creates the tenant, and approval is refused
// while they are missing.

function ensureRegistrationRow(registrationId, now) {
  const existing = db.get('SELECT registration_id FROM registration_databases WHERE registration_id = ?', [registrationId]);
  if (existing) return;
  db.run('INSERT INTO registration_databases (registration_id, created_at, updated_at) VALUES (?, ?, ?)', [
    registrationId,
    now,
    now
  ]);
}

/** What the approval screen needs to know: is a project bound to this request? */
function registrationDatabase(registrationId) {
  const found = db.get('SELECT * FROM registration_databases WHERE registration_id = ?', [registrationId]);
  if (!found) return { ready: false, project_ref: null, project_name: null, projects: [], chosen_at: null };
  let projects = [];
  try {
    projects = found.oauth_projects ? JSON.parse(found.oauth_projects) : [];
  } catch (err) {
    projects = [];
  }
  return {
    ready: Boolean(found.project_ref),
    project_ref: found.project_ref || null,
    project_name: found.project_name || null,
    project_region: found.project_region || null,
    projects,
    chosen_at: found.chosen_at || null
  };
}

async function finishRegistrationOAuth({ found, code, error = null, actor = null, req = null, fetchImpl = null }) {
  const registrationId = found.registration_id;
  const now = new Date().toISOString();
  const back = { registration_id: registrationId };

  if (error) {
    const reason = String(error) === 'access_denied' ? 'إنت رفضت الوصول للتطبيق على Supabase' : 'Supabase رجّع خطأ أثناء الربط';
    db.run('UPDATE supabase_oauth_states SET failed_reason = ? WHERE state = ?', [String(error).slice(0, 120), found.state]);
    audit.log(req, { action: 'registration.db.oauth_refused', entityType: 'registration_request', entityId: registrationId, meta: { error: String(error).slice(0, 120) } });
    return { ...back, ok: false, reason };
  }
  if (!code) return { ...back, ok: false, reason: 'Supabase رجّع من غير كود تصريح — ابدأ الربط من جديد' };

  const exchanged = await supabase.exchangeCode({
    code,
    codeVerifier: found.code_verifier,
    redirectUri: found.redirect_uri,
    fetchImpl
  });
  if (!exchanged.ok) {
    db.run('UPDATE supabase_oauth_states SET failed_reason = ? WHERE state = ?', [exchanged.reason.slice(0, 200), found.state]);
    return { ...back, ok: false, reason: exchanged.reason };
  }

  ensureRegistrationRow(registrationId, now);
  db.run(
    `UPDATE registration_databases
        SET oauth_access_cipher = ?, oauth_refresh_cipher = ?, oauth_expires_at = ?, updated_at = ?
      WHERE registration_id = ?`,
    [
      encrypt(exchanged.accessToken),
      exchanged.refreshToken ? encrypt(exchanged.refreshToken) : null,
      new Date(Date.now() + exchanged.expiresIn * 1000).toISOString(),
      now,
      registrationId
    ]
  );
  audit.log(req, { action: 'registration.db.oauth_authorized', entityType: 'registration_request', entityId: registrationId });

  const listed = await supabase.listProjects(exchanged.accessToken, fetchImpl);
  if (!listed.ok) return { ...back, ok: false, reason: listed.reason };
  const projects = listed.projects.filter((project) => project.ref);
  if (!projects.length) {
    return { ...back, ok: false, reason: 'التطبيق مش شايف أي مشروع — اتأكد إنك اخترت مشروع العميل في شاشة الموافقة' };
  }
  if (projects.length === 1) {
    const picked = bindRegistrationProject({ registrationId, ref: projects[0].ref, project: projects[0], actor, req });
    return { ...back, ...picked, needs_choice: false };
  }

  db.run('UPDATE registration_databases SET oauth_projects = ?, updated_at = ? WHERE registration_id = ?', [
    JSON.stringify(projects.map((project) => ({ ref: project.ref, name: project.name, region: project.region, org: project.organization_slug }))),
    now,
    registrationId
  ]);
  return {
    ...back,
    ok: true,
    needs_choice: true,
    projects: projects.map((project) => ({ ref: project.ref, name: project.name, region: project.region, org: project.organization_slug }))
  };
}

/** «أكمل الربط» on the request: keep the project he picked. */
function bindRegistrationProject({ registrationId, ref, project = null, actor = null, req = null }) {
  const cleanRef = String(ref || '').trim();
  if (!cleanRef) return { ok: false, reason: 'اختار مشروع الأول' };
  const found = db.get('SELECT * FROM registration_databases WHERE registration_id = ?', [registrationId]);
  if (!found) return { ok: false, reason: 'مفيش ربط لسه — اضغط «ربط Supabase» الأول' };
  let projects = [];
  try {
    projects = found.oauth_projects ? JSON.parse(found.oauth_projects) : [];
  } catch (err) {
    projects = [];
  }
  // Only a project Supabase itself listed for this consent can be picked.
  const listed = project || projects.find((item) => item.ref === cleanRef);
  if (!listed) return { ok: false, reason: 'المشروع ده مش من المشاريع اللي Supabase عرضها' };
  const now = new Date().toISOString();
  db.run(
    `UPDATE registration_databases
        SET project_ref = ?, project_name = ?, project_region = ?, oauth_projects = NULL, chosen_at = ?, chosen_by = ?, updated_at = ?
      WHERE registration_id = ?`,
    [cleanRef, listed.name || null, listed.region || null, now, actor ? actor.id : null, now, registrationId]
  );
  audit.log(req, {
    action: 'registration.db.project_chosen',
    entityType: 'registration_request',
    entityId: registrationId,
    meta: { ref: cleanRef }
  });
  return { ok: true, project_ref: cleanRef, project_name: listed.name || null };
}

/**
 * Approval: put the client on the project bound to his request.
 *
 * Everything is derived from the project itself — its URL, its key, a role ZENO
 * creates inside it — so the Founder never copies a key by hand. A failure here
 * means the tenant is not left standing on the platform database: the caller
 * discards it and the request stays pending.
 */
async function attachForApproval({ registrationId, tenantId, actor = null, req = null, fetchImpl = null }) {
  const found = db.get('SELECT * FROM registration_databases WHERE registration_id = ?', [registrationId]);
  if (!found || !found.project_ref) {
    return { ok: false, reason: 'مفيش قاعدة بيانات مربوطة بالعميل ده. اضغط «ربط Supabase» واختار مشروعه الأول' };
  }
  const now = new Date().toISOString();
  ensureRow(tenantId, now);
  db.run(
    `UPDATE tenant_databases
        SET oauth_access_cipher = ?, oauth_refresh_cipher = ?, oauth_expires_at = ?, updated_at = ?
      WHERE tenant_id = ?`,
    [found.oauth_access_cipher, found.oauth_refresh_cipher, found.oauth_expires_at, now, tenantId]
  );
  const done = await completeOAuthProject({ tenantId, ref: found.project_ref, actor, req, fetchImpl });
  return done;
}

async function completeOAuthProject({ tenantId, ref, actor = null, req = null, fetchImpl = null, project = null }) {
  const found = row(tenantId);
  if (!found) return { ok: false, reason: 'مفيش صف قاعدة بيانات للعميل ده' };
  if (!String(ref || '').trim()) return { ok: false, reason: 'اختار مشروع الأول' };

  const token = await accessTokenFor({ tenantId, fetchImpl });
  if (!token.ok) return { ok: false, reason: token.reason };

  const facts = project ? { ok: true, project } : await supabase.getProject(ref, token.accessToken, fetchImpl);
  if (!facts.ok) return { ok: false, reason: facts.reason };

  const keys = await supabase.projectKeys(ref, token.accessToken, fetchImpl);
  if (!keys.ok) return { ok: false, reason: keys.reason };

  const password = supabase.runtimePassword();
  const role = await supabase.ensureRuntimeRole({ ref, accessToken: token.accessToken, password, fetchImpl });
  if (!role.ok) return { ok: false, reason: role.reason };

  const projectUrl = supabase.projectUrlFor(ref);
  // The project's own host is IPv6-only; the pooler is what this container can
  // actually reach, and the grant already allows reading its configuration.
  const pooler = await supabase.poolerConfig(ref, token.accessToken, fetchImpl);
  const connectionString = await supabase.connectionStringFor({ ref, project: facts.project, password, pooler });
  const saved = saveCredentials({ tenantId, projectUrl, serviceKey: keys.serviceKey, connectionString, provider: 'supabase', actor, req });
  if (!saved.ok) return { ok: false, reason: saved.reason };

  db.run('UPDATE tenant_databases SET supabase_ref = ?, supabase_org = ?, supabase_region = ?, oauth_projects = NULL, updated_at = ? WHERE tenant_id = ?', [
    ref,
    facts.project.organization_slug || null,
    facts.project.region || null,
    new Date().toISOString(),
    tenantId
  ]);
  audit.log(req, { action: 'tenant.db.oauth_connected', entityType: 'tenant_database', entityId: tenantId, tenantId, meta: { ref } });

  const attached = await attach({ tenantId, actor, req });
  return {
    ok: attached.ok === true,
    attached: attached.attached === true,
    ref,
    failed: attached.failed || null,
    reason: attached.reason || null,
    report: attached.report || null,
    steps: attached.steps || null
  };
}

// ── Detaching: giving a tenant back to the platform database ───────────────
//
// A tenant who leaves cannot be deleted while he is on his own project, and a
// link with no way off it is a locked door. Detaching is that way off, and it
// is built around one rule: nobody may make a client's data disappear by
// pressing a button.
//
//   · if the project holds rows the platform database does not, detach refuses
//     and says which tables, unless it is asked to copy them back;
//   · copying back is counted before the link is cleared, and a copy that does
//     not land refuses and leaves the link exactly as it was;
//   · only then does the row return to the platform database, and the audit
//     trail records who did it and when.

/**
 * Which columns each public table in the project actually has.
 *
 * One read, so the pre-flight can tell a table of ours from one of his that
 * merely carries our name, without asking about every table separately.
 */
async function publicColumns(client) {
  const result = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`
  );
  const columns = new Map();
  for (const row of result.rows) {
    const table = row.table_name;
    if (!columns.has(table)) columns.set(table, new Set());
    columns.get(table).add(row.column_name);
  }
  return columns;
}

/**
 * How many rows of this tenant each side holds, table by table.
 *
 * A project that was never ours can hold tables with our names — a store built
 * somewhere else has its own products, categories and cart_items. Counting one
 * of those by tenant_id throws, and that used to fail the whole pre-flight, so
 * a detach that would have been safe refused with "column tenant_id does not
 * exist". A table without the column we count by is his, not ours: it is
 * skipped and named in `skipped`, so whoever reads the result knows the
 * pre-flight did not see everything. Only the missing-column case is skipped —
 * a table that is genuinely unreadable still throws, because that one might be
 * ours and hiding rows.
 */
async function compareSides({ tenantId, client }) {
  const present = await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`);
  const ownTables = new Set(present.rows.map((r) => r.table_name));
  const columns = await publicColumns(client);
  const out = [];
  const skipped = [];
  for (const table of merchantTables()) {
    if (!ownTables.has(table)) continue;
    const whole = table === 'shipment_status_catalog' || table === 'cart_items';
    // A whole-table count needs no tenant_id, but it still has to be our shape:
    // our cart_items is the one with cart_id.
    const countedBy = whole ? 'cart_id' : 'tenant_id';
    const known = columns.get(table);
    if (!known || !known.has(countedBy)) {
      skipped.push(table);
      continue;
    }
    const remote = whole
      ? Number((await client.query(`SELECT count(*)::int AS n FROM ${quoteIdent(table)}`)).rows[0].n || 0)
      : Number((await client.query(`SELECT count(*)::int AS n FROM ${quoteIdent(table)} WHERE tenant_id = $1`, [tenantId])).rows[0].n || 0);
    const shared = sharedRowsFor(table, tenantId).length;
    out.push({ table, remote, shared, whole });
  }
  if (skipped.length) {
    console.warn(`detach pre-flight: skipped ${skipped.length} table(s) that carry one of our names but not the column we count by: ${skipped.join(', ')}`);
  }
  return { sides: out, skipped };
}

/** Bring the rows the project holds and the platform database does not. */
async function copyBackRows({ client, sides, tenantId }) {
  const copied = [];
  for (const side of sides) {
    if (side.remote <= side.shared) continue;
    const rows = side.whole
      ? (await client.query(`SELECT * FROM ${quoteIdent(side.table)}`)).rows
      : (await client.query(`SELECT * FROM ${quoteIdent(side.table)} WHERE tenant_id = $1`, [tenantId])).rows;
    if (!rows.length) continue;
    const columns = Object.keys(rows[0]);
    const chunk = 200;
    let landed = 0;
    for (let start = 0; start < rows.length; start += chunk) {
      const slice = rows.slice(start, start + chunk);
      const values = [];
      const tuples = slice.map((row) => {
        const marks = columns.map((column) => {
          values.push(row[column] === undefined ? null : row[column]);
          return `$${values.length}`;
        });
        return `(${marks.join(', ')})`;
      });
      const sql = `INSERT INTO ${quoteIdent(side.table)} (${columns.map(quoteIdent).join(', ')})
                   VALUES ${tuples.join(', ')} ON CONFLICT DO NOTHING`;
      // Deliberately the platform side: a statement naming a merchant table
      // would otherwise be routed straight back to the project it came from.
      const result = db.sharedRun(sql, values);
      // The platform-side helper answers with `changes`; the project client
      // answers with `rowCount`. Both mean the same thing here.
      landed += Number((result && (result.changes !== undefined ? result.changes : result.rowCount)) || 0);
    }
    copied.push({ table: side.table, from_project: side.remote, landed });
  }
  return copied;
}

/**
 * «افصل القاعدة»: return the tenant to the platform database.
 *
 * Refuses while the project holds rows the platform does not, unless copyBack
 * is set; and a copy that does not land leaves everything as it was.
 */
async function detach({ tenantId, actor = null, req = null, copyBack = false, clientFactory = null }) {
  const found = row(tenantId);
  if (!found || found.provider === 'shared' || (!found.project_url && (!found.status || found.status === 'none'))) {
    return { ok: false, reason: 'العميل مش مربوط بمشروع خارجي — مفيش حاجة نفصلها' };
  }
  const tenant = db.get('SELECT id, name, slug FROM tenants WHERE id = ?', [tenantId]);
  if (!tenant) return { ok: false, reason: 'العميل مش موجود' };

  const connectionString = decrypt(found.conn_cipher);
  if (!connectionString) {
    // Never reached the point of holding data there: clearing the link strands
    // nothing.
    clearLink({ tenantId, actor, req, copied: [] });
    return { ok: true, detached: true, copied: [] };
  }

  let client = null;
  let sides = [];
  let skipped = [];
  try {
    client = clientFactory ? clientFactory(connectionString) : pgClient(withTimeout(connectionString));
    if (client.connect) await client.connect();
    const pre = await compareSides({ tenantId, client });
    sides = pre.sides;
    skipped = pre.skipped;
  } catch (err) {
    // The one column this read counts by is tenant_id. When the project answers
    // that it has tables with our names and no such column, say so in the red
    // line instead of leaving the next reader to guess.
    const hint = /does not exist|42703/.test(String(err.message))
      ? ' المشروع فيه جداول بأسماء جداولنا من غير عمود tenant_id — دي جداول المشروع مش جداولنا، والفصل بيتخطاها.'
      : '';
    return {
      ok: false,
      reason: `تعذر قراءة المشروع عشان نتأكد إن مفيش بيانات هتضيع: ${err.message}. مفيش حاجة اتغيرت.${hint}`,
      skipped_tables: skipped
    };
  }

  const missing = sides.filter((side) => side.remote > side.shared);
  let copied = [];
  if (missing.length) {
    if (!copyBack) {
      try {
        if (client && client.end) await client.end();
      } catch (err) {
        /* the refusal is what matters */
      }
      return {
        ok: false,
        needs_copy: true,
        tables: missing.map((side) => ({ table: side.table, in_project: side.remote, on_platform: side.shared })),
        skipped_tables: skipped,
        reason: `المشروع فيه صفوف مش موجودة على قاعدة المنصة (${missing.map((side) => side.table).join('، ')}). لو فصلنا دلوقتي البيانات دي هتضيع — انقلها الأول.`
      };
    }
    try {
      copied = await copyBackRows({ client, sides: missing, tenantId });
      const after = await compareSides({ tenantId, client });
      const stillShort = after.sides.filter((side) => side.remote > side.shared);
      if (stillShort.length) {
        return {
          ok: false,
          reason: `النقل للمنصة ما كملش (${stillShort.map((side) => `${side.table} ${side.shared}/${side.remote}`).join('، ')}). المشروع زي ما هو ومفيش حاجة اتغيرت.`
        };
      }
    } catch (err) {
      return { ok: false, reason: `تعذر نقل البيانات للمنصة: ${err.message}. المشروع زي ما هو ومفيش حاجة اتغيرت.` };
    }
  }

  try {
    if (client && client.end) await client.end();
  } catch (err) {
    /* the rows are on the platform side now */
  }
  clearLink({ tenantId, actor, req, copied });
  return {
    ok: true,
    detached: true,
    copied,
    skipped_tables: skipped,
    tables: sides.map((side) => ({ table: side.table, in_project: side.remote, on_platform: side.shared }))
  };
}

/** The switch back, and the audit line that says who did it. */
function clearLink({ tenantId, actor = null, req = null, copied = [] }) {
  const now = new Date().toISOString();
  db.run(
    `UPDATE tenant_databases
        SET provider = 'shared', status = 'none', project_url = NULL, key_cipher = NULL, key_last4 = NULL,
            conn_cipher = NULL, supabase_ref = NULL, supabase_org = NULL, supabase_region = NULL,
            oauth_access_cipher = NULL, oauth_refresh_cipher = NULL, oauth_expires_at = NULL, oauth_scope = NULL,
            oauth_projects = NULL, attached_at = NULL, copy_report = NULL, last_error = NULL,
            updated_at = ?, updated_by = ?
      WHERE tenant_id = ?`,
    [now, actor ? actor.id : null, tenantId]
  );
  router.invalidate(tenantId);
  audit.log(req, {
    action: 'tenant.db.detached',
    entityType: 'tenant_database',
    entityId: tenantId,
    tenantId,
    meta: { copied: copied.length }
  });
}

module.exports = {
  state,
  saveCredentials,
  verify,
  provision,
  attach,
  testConnection,
  checkConnection,
  noteConnectionFailure,
  noteConnectionOk,
  copyTenantData,
  parseUrl,
  encrypt,
  decrypt,
  merchantTables,
  startOAuth,
  finishOAuth,
  completeOAuthProject,
  registrationDatabase,
  finishRegistrationOAuth,
  bindRegistrationProject,
  attachForApproval,
  detach,
  oauthRedirectUri,
  randomId: () => security.randomId('tdb')
};
