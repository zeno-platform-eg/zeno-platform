'use strict';
/**
 * Repair one tenant's own database, in place.
 *
 *   node scripts/repair-tenant-database.js --tenant tnt_… --yes
 *
 * The work itself lives in src/services/tenantRepair.js, so the same repair is
 * available to this script and to the token-guarded one-shot route. This file
 * is only the argument handling and the printing.
 *
 * It refuses to run without both the tenant id and --yes, prints counts and
 * statuses only, and exits non-zero on the first failure without retrying.
 */
const db = require('../src/db');
const { repairTenant } = require('../src/services/tenantRepair');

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

async function main() {
  const { tenant, yes } = args(process.argv.slice(2));
  if (!tenant || !yes) {
    console.error('usage: node scripts/repair-tenant-database.js --tenant <tenant id> --yes');
    process.exit(2);
  }
  const result = await repairTenant({ tenantId: tenant });
  for (const step of result.steps || []) console.log(`[repair] ${step.step}: ${step.ok ? 'ok' : 'FAILED'} · ${step.detail}`);
  if (!result.ok) {
    console.error(`[repair] FAILED: ${result.error}`);
    process.exit(1);
  }
  const s = result.summary || {};
  console.log(`[repair] status ${s.status} · schema_version ${s.schema_version} · copy_report ${s.copy_tables} tables, ${s.copy_rows} rows, missing ${s.copy_missing}`);
  console.log('[repair] done');
  db.close();
}

main().catch((err) => {
  console.error(`[repair] FAILED at unexpected: ${err && err.message ? err.message : err}`);
  process.exit(1);
});
