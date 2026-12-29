'use strict';
/**
 * Grant every existing tenant the modules its plan buys.
 *
 * A tenant approved before the plan wrote its modules has none, so his menu is
 * empty and every workspace screen refuses him. This walks the tenants once, on
 * boot, and gives each one what his current plan covers. It is idempotent: a
 * tenant that already holds an active module is left alone.
 *
 * The modules come from the plan's own code, through the same table a plan
 * change reads, so a tenant never receives a module his package does not carry.
 *
 * It runs before the server and it is not allowed to stop the boot: a backfill
 * that fails is a tenant with an empty menu, not a reason to keep the whole
 * platform down. A failure is printed with the tenants it left without modules,
 * and every run is recorded in the platform settings so Control's system health
 * shows it instead of leaving it in a log nobody reads.
 */
const db = require('../src/db');
const plans = require('../src/services/plans');
const modules = require('../src/services/modules');
const subscriptions = require('../src/services/subscriptions');
const settings = require('../src/services/settings');

const STATUS_KEY = 'modules.backfill';

/** Record how the run went, for Control. A failed write here never stops the run. */
function record(status) {
  try {
    settings.set(STATUS_KEY, status);
  } catch (err) {
    console.error('module backfill: could not record its result:', err && err.message ? err.message : err);
  }
}

/** Let the process end: the database worker keeps it alive otherwise, and the boot waits here. */
function done() {
  try {
    db.close();
  } catch (err) {
    // Nothing to close, or nothing left to close it with: the run is over either way.
  }
}

function main() {
  const tenants = db.all("SELECT id, name FROM tenants WHERE status <> 'closed'");
  let granted = 0;
  const left = [];
  for (const tenant of tenants) {
    const held = modules.modulesFor(tenant.id);
    if (held.length) continue;
    const sub = subscriptions.currentForTenant(tenant.id);
    const plan = sub ? plans.getById(sub.plan_id) : null;
    if (!plan) {
      console.log(`no current plan: ${tenant.name} — subscription ${sub ? `${sub.status} / ${sub.plan_id}` : 'none'}`);
      continue;
    }
    const wanted = subscriptions.modulesForPlan(plan);
    try {
      for (const module of wanted) modules.setModule(tenant.id, module, 'active', plan.code);
    } catch (err) {
      left.push({ tenant: tenant.name, id: tenant.id, error: err && err.message ? err.message : String(err) });
      console.error(`module backfill: ${tenant.name} (${tenant.id}) still holds no modules: ${err && err.message ? err.message : err}`);
      continue;
    }
    if (wanted.length) {
      granted += 1;
      console.log(`modules granted: ${tenant.name} → ${wanted.join(' + ')} (${plan.code})`);
    }
  }
  return { granted, left };
}

try {
  const { granted, left } = main();
  if (left.length) {
    console.error(
      `module backfill failed for ${left.length} tenant(s): ${left.map((row) => row.tenant).join(', ')}. ` +
        'Each of them keeps an empty menu and every workspace screen refuses them until a later run succeeds.'
    );
    record({ ok: false, at: new Date().toISOString(), granted, failed: left });
    done();
  } else {
    console.log(`module backfill done — ${granted} tenant(s) updated`);
    record({ ok: true, at: new Date().toISOString(), granted });
    done();
  }
} catch (err) {
  const message = err && err.message ? err.message : String(err);
  console.error(
    `module backfill did not run: ${message}. Tenants that were created without modules keep an empty menu ` +
      'and every workspace screen refuses them until a later run succeeds. The boot continues.'
  );
  record({ ok: false, at: new Date().toISOString(), error: message });
  done();
}
