'use strict';
/**
 * Grant every existing tenant the modules its plan buys.
 *
 * A tenant approved before the plan wrote its modules has none, so his menu is
 * empty and every workspace screen refuses him. This walks the tenants once, on
 * boot, and gives each one what his current plan covers. It is idempotent: a
 * tenant that already holds an active module is left alone.
 */
const db = require('../src/db');
const entitlements = require('../src/services/entitlements');
const modules = require('../src/services/modules');

function main() {
  const tenants = db.all("SELECT id, name FROM tenants WHERE status <> 'closed'");
  let granted = 0;
  for (const tenant of tenants) {
    const held = modules.modulesFor(tenant.id);
    if (held.length) continue;
    const plan = entitlements.activePlan(tenant.id);
    if (!plan) {
      const sub = db.get('SELECT status, plan_id FROM subscriptions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenant.id]);
      console.log(`no current plan: ${tenant.name} — subscription ${sub ? `${sub.status} / ${sub.plan_id}` : 'none'}`);
      continue;
    }
    const wanted = modules.modulesForSystem(plan.system);
    for (const module of wanted) modules.setModule(tenant.id, module, 'active', plan.code);
    if (wanted.length) {
      granted += 1;
      console.log(`modules granted: ${tenant.name} → ${wanted.join(' + ')} (${plan.code})`);
    }
  }
  console.log(`module backfill done — ${granted} tenant(s) updated`);
  db.close();
}

try {
  main();
} catch (err) {
  console.error('module backfill failed:', err && err.message ? err.message : err);
  process.exitCode = 1;
}
