'use strict';
/**
 * Repair one tenant's own database, in place.
 *
 *   node scripts/repair-tenant-database.js --tenant tnt_… --yes
 *
 * Why this exists: a tenant's project can be left unable to accept ZENO's own
 * role (the password ZENO wrote drifts, or the schema falls behind the code
 * because tables were added after his rows were copied). Neither is a copy
 * problem and neither may be fixed by moving him back to the platform
 * database. This script does the smallest set of things that makes his desk
 * work again, and nothing else:
 *
 *   · it never detaches, never copies rows, never drops or truncates anything,
 *     and never calls completeOAuthProject (which would re-run the copy);
 *   · the row it touches is written to a file before it changes, so the old
 *     credential and status can be put back exactly;
 *   · the connection string is rebuilt the way the app builds it and stored
 *     encrypted, with the status left exactly as it was, so routing never
 *     leaves his project;
 *   · it stops at the first failure, prints which step and why, and exits
 *     non-zero. It does not retry.
 *
 * It prints counts and statuses only: no key, no password, no connection string.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const db = require('../src/db');
const secrets = require('../src/core/secrets');
const supabase = require('../src/services/supabaseConnect');
const tenantDb = require('../src/services/tenantDb');

function args(argv) {
  const out = { tenant: null, yes: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--yes') out.yes = true;
    else if (arg === '--tenant') out.tenant = argv[i + 1] || null;
    else if (arg.startsWith('--tenant=')) out.tenant = arg.slice('--tenant='.length);
  }
  return out;
}

function stop(step, err) {
  console.error(`[repair] FAILED at ${step}: ${err && err.message ? err.message : err}`);
  process.exit(1);
}

async function main() {
  const { tenant, yes } = args(process.argv.slice(2));
  if (!tenant || !yes) {
    console.error('usage: node scripts/repair-tenant-database.js --tenant <tenant id> --yes');
    process.exit(2);
  }

  const row = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenant]);
  if (!row) stop('load', new Error('no tenant_databases row for that tenant'));
  if (row.status !== 'attached') stop('load', new Error(`tenant is not attached (status ${row.status}); nothing to repair`));
  if (!row.supabase_ref) stop('load', new Error('the row has no project ref'));

  // The way back, before anything is touched.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(os.tmpdir(), `tenant-databases-${tenant}-${stamp}.json`);
  fs.writeFileSync(backupPath, JSON.stringify(row), { mode: 0o600 });
  console.log(`[repair] row backed up to ${backupPath}`);

  // 1. A working login. The role exists; its password is what drifted. If the
  //    role is genuinely gone this creates it, which is the same repair.
  const token = secrets.decrypt(row.oauth_access_cipher);
  if (!token) stop('token', new Error('no usable access token on the row — the Supabase link needs re-authorising'));
  const password = supabase.runtimePassword();
  const role = await supabase.ensureRuntimeRole({ ref: row.supabase_ref, accessToken: token, password });
  if (role.ok !== true) stop('role', new Error(role.reason || 'the project refused the role change'));
  console.log(`[repair] role ${supabase.RUNTIME_ROLE} is set in the project`);

  // 2. The connection string, built exactly as the connect flow builds it.
  const project = await supabase.getProject(row.supabase_ref, token);
  if (project.ok !== true) stop('project', new Error(project.reason || 'the project could not be read'));
  const pooler = await supabase.poolerConfig(row.supabase_ref, token);
  const connectionString = await supabase.connectionStringFor({
    ref: row.supabase_ref,
    project: project.project,
    password,
    pooler
  });

  // 3. Stored encrypted, status untouched: the tenant never stops answering on
  //    his own project, not even for one request.
  db.run('UPDATE tenant_databases SET conn_cipher = ?, updated_at = ? WHERE tenant_id = ?', [
    secrets.encrypt(connectionString),
    new Date().toISOString(),
    tenant
  ]);
  const target = new URL(connectionString);
  console.log(`[repair] connection saved · host ${target.hostname} · user ${target.username} · status ${row.status}`);

  // 4. The schema, from the start. Every statement is CREATE IF NOT EXISTS and
  //    the planner refuses anything destructive before it runs, so this creates
  //    what the copy never made and leaves every row where it is. Resuming at
  //    the stored version is not used on purpose: tables added after the copy
  //    sit at lower positions in the plan, so a resume would skip them.
  db.run('UPDATE tenant_databases SET schema_version = 0, updated_at = ? WHERE tenant_id = ?', [
    new Date().toISOString(),
    tenant
  ]);
  const provisioned = await tenantDb.provision({ tenantId: tenant });
  if (provisioned.ok !== true) stop('schema', new Error(provisioned.reason || 'provisioning failed'));
  console.log(`[repair] schema applied · ${provisioned.applied} statement(s) · version ${provisioned.schemaVersion}`);

  // 5. The proof the desk needs: a live connection, as the app will open it.
  const test = await tenantDb.testConnection({ tenantId: tenant });
  for (const step of test.steps || []) console.log(`[repair] ${step.key}: ${step.ok ? 'ok' : 'FAILED'} · ${step.detail}`);
  if (test.ok !== true) stop('verify', new Error(test.reason || 'the connection test failed'));

  const after = db.get('SELECT status, schema_version, copy_report FROM tenant_databases WHERE tenant_id = ?', [tenant]);
  const report = after && after.copy_report ? JSON.parse(after.copy_report) : null;
  console.log(`[repair] status ${after.status} · schema_version ${after.schema_version} · copy_report ${report ? `${report.tables ? report.tables.length : 0} tables, ${report.copied} rows, missing ${(report.missing_tables || []).length}` : 'none'}`);
  console.log('[repair] done');
  db.close();
}

main().catch((err) => stop('unexpected', err));
