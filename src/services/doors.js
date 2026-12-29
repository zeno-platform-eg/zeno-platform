'use strict';
/**
 * The sign-in door.
 *
 * The role is part of the credential, not a label: an account signs in only
 * through a door it actually holds, and a wrong door is refused with a plain
 * Arabic sentence. A tenant's own address only opens that tenant's accounts.
 *
 * Refusing after the session exists would leave it half open, so the caller
 * revokes it. This module answers the question; the caller does the revoking.
 *
 * A door the table below does not name is not refused: an older page that posts
 * no role, or a role this build has not learned yet, signs in exactly as it does
 * today. Only a door that is named is enforced.
 */
const BASIC_DOORS = ['owner', 'manager'];

const DOORS = {
  app: {
    // The owner door is the owner role alone.
    owner: ['owner'],
    // The staff door covers every staff role the tenant defined, custom roles
    // included, so a role the owner builds is reachable without a second door.
    manager: null,
    merchant: ['store_manager', 'seller_owner', 'admin'],
    receiving: null,
    courier: ['delivery_agent']
  },
  ship: {
    owner: ['owner'],
    manager: ['shipping_manager'],
    courier: ['delivery_agent'],
    receiving: ['shipping_staff']
  },
  control: {
    owner: ['super_admin'],
    support: ['platform_support'],
    accountant: ['platform_accountant']
  }
};

/**
 * The doors a plan actually opens.
 *
 * The self_registration feature is the plan's own word on this: a plan that
 * turns it off has no merchant door and no delegate door, because its people
 * are the owner and the staff he creates himself. Anything else is the plan
 * saying nothing, and nothing is not a restriction.
 */
function planDoors(tenantId) {
  if (!tenantId) return null;
  let rule = null;
  try {
    rule = require('./entitlements').rule(tenantId, 'self_registration');
  } catch (err) {
    return null;
  }
  if (!rule || rule.enabled) return null;
  return BASIC_DOORS.slice();
}

/** The same list a plan opens, applied to the doors a screen wants to draw. */
function forTenant(tenantId, list) {
  const allowed = planDoors(tenantId);
  if (!allowed || !Array.isArray(list)) return list;
  const kept = list.filter((door) => allowed.includes(door && door.key));
  return kept.length ? kept : list.slice(0, 1);
}

function check({ db, surface = 'app', system = '', door = '', user = null, tenantSlug = '' }) {
  const ok = { ok: true };
  const slug = String(tenantSlug || '').trim().toLowerCase();
  const chosen = String(door || '').trim();
  if (!user) return ok;
  let addressTenant = null;

  // A tenant's address opens that tenant's people and nobody else's.
  if (slug) {
    const tenant = db.get('SELECT id FROM tenants WHERE lower(slug) = ?', [slug]);
    addressTenant = tenant || null;
    const member = tenant
      ? db.get("SELECT 1 AS x FROM tenant_members WHERE tenant_id = ? AND user_id = ? AND status = 'active'", [tenant.id, user.id])
      : null;
    if (!member) {
      return {
        ok: false,
        status: 403,
        code: 'wrong_tenant',
        messageEn: 'This account does not belong to that company',
        messageAr: 'الحساب ده مش تابع للشركة اللي بتدخل من عنوانها. استخدم عنوان شركتك.'
      };
    }
  }

  if (!chosen) return ok;

  const table = DOORS[system === 'ship' ? 'ship' : surface] || DOORS.app;
  if (!Object.prototype.hasOwnProperty.call(table, chosen)) return ok; // an unnamed door is not ours to refuse

  // The plan's own door list, checked before the role: a door the plan does not
  // carry is refused even for a person who holds the role, so a door that is
  // not drawn is also a door that will not open.
  if (surface !== 'control') {
    const tenantId = addressTenant
      ? addressTenant.id
      : (db.get("SELECT tenant_id FROM tenant_members WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1", [user.id]) || {}).tenant_id;
    const planAllowed = planDoors(tenantId);
    if (planAllowed && !planAllowed.includes(chosen)) {
      return {
        ok: false,
        status: 403,
        code: 'door_not_in_plan',
        messageEn: 'That door is not on your plan. Your plan opens the owner and staff doors; upgrade to open the rest.',
        messageAr: 'البوابة دي مش ضمن باقتك. باقتك الحالية بتفتح بوابة المالك والمستخدم بس. لو محتاج باقي البوابات، ارقى الباقة.'
      };
    }
  }

  const allowedRoles = table[chosen];
  let permitted = false;

  if (chosen === 'manager' || chosen === 'receiving') {
    // Every active member whose role is neither the owner's nor a delivery
    // agent's comes in through the staff door, custom roles included.
    permitted = !!db.get(
      "SELECT 1 AS x FROM tenant_members WHERE user_id = ? AND status = 'active' AND role_key NOT IN ('owner', 'delivery_agent')",
      [user.id]
    );
  } else if (allowedRoles) {
    if (surface === 'control') {
      permitted = allowedRoles.includes(user.platformRole);
    } else {
      const marks = allowedRoles.map(() => '?').join(', ');
      permitted = !!db.get(
        `SELECT 1 AS x FROM tenant_members WHERE user_id = ? AND status = 'active' AND role_key IN (${marks})`,
        [user.id, ...allowedRoles]
      );
    }
  }

  if (permitted) return ok;
  return {
    ok: false,
    status: 403,
    code: 'wrong_role_door',
    messageEn: 'This account does not hold that role',
    messageAr: 'الحساب ده مش مسجل بالدور اللي اخترته. اختار الدور الصح أو كلّم مالك الحساب.'
  };
}

module.exports = { check, forTenant, planDoors, DOORS, BASIC_DOORS };
