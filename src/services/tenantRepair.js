'use strict';
/**
 * Bringing one tenant's own database back to a working state, in place.
 *
 * Two things go wrong with a project of his own, and neither is a copy problem:
 * the password ZENO wrote for its own role drifts, and the schema falls behind
 * the code when tables are added after his rows were moved. Both are repaired
 * here, and nothing else is touched:
 *
 *   · never detach, never copy rows, never drop or truncate, never re-run the
 *     connect flow — completeOAuthProject sets the row back to `pending`, and
 *     attach() would then copy the platform's data over a tenant who has been
 *     live for hours. That is a worse outcome than the outage.
 *   · the row is written to a file before it changes, so the old credential and
 *     status can be put back exactly.
 *   · the status is left as it was, so routing never leaves his project.
 *   · the first failure ends it, with the step named. Nothing is retried.
 *
 * Every value returned here is a count, a status, a host or a username. No key,
 * no password and no connection string ever leaves this module.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const db = require('../db');
const secrets = require('../core/secrets');
const supabase = require('./supabaseConnect');
const tenantDb = require('./tenantDb');
const router = require('../db/router');

function backupRow(row) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(os.tmpdir(), `tenant-databases-${row.tenant_id}-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify(row), { mode: 0o600 });
  return file;
}

async function repairTenant({ tenantId }) {
  const steps = [];
  const row = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
  if (!row) return { ok: false, steps, error: 'no tenant_databases row for that tenant' };
  if (row.status !== 'attached') {
    return { ok: false, steps, error: `tenant is not attached (status ${row.status}); nothing to repair` };
  }
  if (!row.supabase_ref) return { ok: false, steps, error: 'the row has no project ref' };

  const backup = backupRow(row);
  steps.push({ step: 'backup', ok: true, detail: backup });

  const token = secrets.decrypt(row.oauth_access_cipher);
  if (!token) return { ok: false, steps, error: 'no usable access token on the row — the Supabase link needs re-authorising' };

  const password = supabase.runtimePassword();
  const role = await supabase.ensureRuntimeRole({ ref: row.supabase_ref, accessToken: token, password });
  if (role.ok !== true) return { ok: false, steps, error: `role: ${role.reason || 'the project refused the role change'}` };
  steps.push({ step: 'role', ok: true, detail: `${supabase.RUNTIME_ROLE} set in the project` });

  const project = await supabase.getProject(row.supabase_ref, token);
  if (project.ok !== true) return { ok: false, steps, error: `project: ${project.reason || 'the project could not be read'}` };
  const pooler = await supabase.poolerConfig(row.supabase_ref, token);
  const connectionString = await supabase.connectionStringFor({
    ref: row.supabase_ref,
    project: project.project,
    password,
    pooler
  });

  db.run('UPDATE tenant_databases SET conn_cipher = ?, updated_at = ? WHERE tenant_id = ?', [
    secrets.encrypt(connectionString),
    new Date().toISOString(),
    tenantId
  ]);
  router.invalidate(tenantId);
  const target = new URL(connectionString);
  steps.push({ step: 'connection', ok: true, detail: `host ${target.hostname} · user ${target.username} · status ${row.status}` });

  // From the start, not from the stored version: tables added after the copy
  // sit at lower positions in the plan, so a resume would skip them.
  db.run('UPDATE tenant_databases SET schema_version = 0, updated_at = ? WHERE tenant_id = ?', [
    new Date().toISOString(),
    tenantId
  ]);
  const provisioned = await tenantDb.provision({ tenantId });
  if (provisioned.ok !== true) return { ok: false, steps, error: `schema: ${provisioned.reason || 'provisioning failed'}` };
  steps.push({ step: 'schema', ok: true, detail: `${provisioned.applied} statement(s) · version ${provisioned.schemaVersion}` });

  const test = await tenantDb.testConnection({ tenantId });
  for (const step of test.steps || []) steps.push({ step: `verify:${step.key}`, ok: step.ok === true, detail: step.detail });
  if (test.ok !== true) return { ok: false, steps, error: `verify: ${test.reason || 'the connection test failed'}` };

  const after = db.get('SELECT status, schema_version, copy_report FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
  let report = null;
  try {
    report = after && after.copy_report ? JSON.parse(after.copy_report) : null;
  } catch (err) {
    report = null;
  }
  return {
    ok: true,
    steps,
    summary: {
      status: after ? after.status : null,
      schema_version: after ? after.schema_version : null,
      copy_tables: report && report.tables ? report.tables.length : null,
      copy_rows: report ? report.copied : null,
      copy_missing: report && report.missing_tables ? report.missing_tables.length : null
    }
  };
}

module.exports = { repairTenant };
