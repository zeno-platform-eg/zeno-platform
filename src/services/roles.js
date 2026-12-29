'use strict';
/**
 * Roles as data, per tenant.
 *
 * A system role (tenant_id NULL) ships with the platform. A role the owner builds
 * is a row in the same `roles` table with his tenant_id, and it is granted
 * permissions through the same `role_permissions` rows the platform's roles use.
 * That means the existing server-side check — rbac.can(req, key) — enforces a
 * custom role exactly as it enforces a built-in one, with no second code path.
 *
 * An owner can also define his own permission key for something only his business
 * cares about. Such a key is stored in the same catalogue with his tenant_id and
 * is enforced by the same check; it takes effect on any action that asks for it.
 */
const db = require('../db');
const rbac = require('../core/rbac');
const security = require('../core/security');

/**
 * The built-in roles that apply to the systems this tenant holds. A role with no
 * system (owner, admin) belongs to all of them.
 */
function systemRoles(systems = null) {
  const rows = db.all("SELECT * FROM roles WHERE scope = 'tenant' AND tenant_id IS NULL ORDER BY system, key");
  if (!systems || !systems.length) return rows;
  return rows.filter((row) => !row.system || systems.includes(row.system));
}

/**
 * The roles this tenant can hand to a person.
 *
 * His own system's built-in roles, and the ones he built himself. A built-in
 * role with no system - the account owner, the platform's admin, a customer, a
 * shipping company's owner - is the platform's own vocabulary, not something a
 * shop hands to a member of staff. Showing them invited him to hand someone a
 * platform role by accident, so they are out of his list and out of his editor.
 */
function assignable(tenantId, modules = []) {
  // A caller that passes a module list is asking about a tenant, and a tenant
  // holding nothing can hand out no system role at all: an empty list is an
  // answer, not a missing one. Only a caller with no list at all (a platform
  // screen) sees every system.
  const scoped = Array.isArray(modules);
  const systems = (modules || []).filter((m) => ['store', 'seller', 'ship'].includes(m));
  const builtIn = db
    .all("SELECT * FROM roles WHERE scope = 'tenant' AND tenant_id IS NULL AND system IS NOT NULL ORDER BY system, key")
    .filter((row) => (scoped ? systems.includes(row.system) : true));
  return [...builtIn, ...customRoles(tenantId)];
}

function customRoles(tenantId) {
  return db.all("SELECT * FROM roles WHERE scope = 'tenant' AND tenant_id = ? ORDER BY name_ar", [tenantId]);
}

function all(tenantId, systems = null) {
  return [...systemRoles(systems), ...customRoles(tenantId)];
}

function permissionCatalogue(tenantId, systems = null) {
  const rows = db.all(
    "SELECT key, category, name_ar, name_en, tenant_id, system FROM permissions WHERE scope = 'tenant' AND (tenant_id IS NULL OR tenant_id = ?) ORDER BY category, key",
    [tenantId]
  );
  if (!systems || !systems.length) return rows;
  return rows.filter((row) => !row.system || systems.includes(row.system));
}

function permissionsOf(roleKey) {
  return Array.from(rbac.permissionsForRole(roleKey)).sort();
}

function get(tenantId, roleKey) {
  const role = db.get("SELECT * FROM roles WHERE key = ? AND scope = 'tenant' AND (tenant_id IS NULL OR tenant_id = ?)", [roleKey, tenantId]);
  if (!role) return null;
  return { role, permissions: permissionsOf(roleKey), system: !role.tenant_id };
}

function slugKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24) || 'role';
}

/** Build a role for this tenant from a set of permission keys. */
function create({ tenantId, nameAr, nameEn = '', permissions = [], system = null }) {
  const name = String(nameAr || '').trim();
  if (name.length < 2) throw new Error('اكتب اسم الدور');
  const valid = new Set(permissionCatalogue(tenantId).map((p) => p.key));
  const keys = permissions.filter((key) => valid.has(key));
  if (!keys.length) throw new Error('اختار صلاحية واحدة على الأقل للدور');
  const key = `tn_${security.randomId('r').replace(/[^a-z0-9]/gi, '').slice(0, 10).toLowerCase()}_${slugKey(name)}`.slice(0, 60);
  const now = new Date().toISOString();
  db.run('INSERT INTO roles (key, scope, name_ar, name_en, tenant_id, system) VALUES (?, ?, ?, ?, ?, ?)', [key, 'tenant', name, nameEn || name, tenantId, system]);
  for (const permission of keys) {
    db.run('INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES (?, ?)', [key, permission]);
  }
  rbac.invalidate();
  return key;
}

function setPermissions({ tenantId, roleKey, permissions = [] }) {
  const role = db.get("SELECT * FROM roles WHERE key = ? AND tenant_id = ?", [roleKey, tenantId]);
  if (!role) throw new Error('الدور ده مش من أدوار حسابك');
  const valid = new Set(permissionCatalogue(tenantId).map((p) => p.key));
  const keys = new Set(permissions.filter((key) => valid.has(key)));
  db.run('DELETE FROM role_permissions WHERE role_key = ?', [roleKey]);
  for (const key of keys) {
    db.run('INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES (?, ?)', [roleKey, key]);
  }
  rbac.invalidate();
  return keys.size;
}

function rename({ tenantId, roleKey, nameAr, nameEn = '' }) {
  const role = db.get("SELECT * FROM roles WHERE key = ? AND tenant_id = ?", [roleKey, tenantId]);
  if (!role) throw new Error('الدور ده مش من أدوار حسابك');
  const name = String(nameAr || '').trim();
  if (name.length < 2) throw new Error('اكتب اسم الدور');
  db.run('UPDATE roles SET name_ar = ?, name_en = ? WHERE key = ?', [name, nameEn || name, roleKey]);
  return true;
}

function remove({ tenantId, roleKey }) {
  const role = db.get("SELECT * FROM roles WHERE key = ? AND tenant_id = ?", [roleKey, tenantId]);
  if (!role) throw new Error('الدور ده مش من أدوار حسابك');
  const used = db.get('SELECT count(*) AS c FROM tenant_members WHERE tenant_id = ? AND role_key = ?', [tenantId, roleKey]).c;
  if (used > 0) throw new Error('فيه ناس على الدور ده. غيّر دورهم الأول.');
  db.run('DELETE FROM role_permissions WHERE role_key = ?', [roleKey]);
  db.run('DELETE FROM roles WHERE key = ?', [roleKey]);
  rbac.invalidate();
  return true;
}

/** A permission key the owner defines for his own business. */
function definePermission({ tenantId, nameAr, category = 'workspace' }) {
  const name = String(nameAr || '').trim();
  if (name.length < 2) throw new Error('اكتب اسم الصلاحية');
  const key = `t.${tenantId.slice(-6)}.${slugKey(name)}`.slice(0, 80);
  const exists = db.get('SELECT 1 AS x FROM permissions WHERE key = ?', [key]);
  if (exists) throw new Error('فيه صلاحية بالاسم ده');
  db.run(
    "INSERT INTO permissions (key, scope, category, name_ar, name_en, tenant_id) VALUES (?, 'tenant', ?, ?, ?, ?)",
    [key, category, name, name, tenantId]
  );
  return key;
}

/**
 * The doors a tenant's sign-in page shows.
 *
 * A door is a scope, not one role: «المستخدم» covers every staff role the tenant
 * defined, «التاجر» the shop-running roles, «المندوب» the delivery roles. The list
 * is built from the systems the tenant actually holds, so a shipping company does
 * not get a store's door and a store does not get a receiving clerk's.
 */
function loginDoors(tenantId, modules = []) {
  const systems = (modules || []).filter((m) => ['store', 'seller', 'ship'].includes(m));
  const has = (system) => !systems.length || systems.includes(system);
  const doors = [{ key: 'owner', ar: 'المالك', en: 'Owner', icon: 'owner', buttonAr: 'دخول بوابة المالك', buttonEn: 'Owner portal sign-in' }];
  if (has('store') || has('seller')) {
    doors.push({ key: 'manager', ar: 'المستخدم', en: 'Staff', icon: 'user', buttonAr: 'دخول بوابة المستخدم', buttonEn: 'Staff portal sign-in' });
    doors.push({ key: 'merchant', ar: 'التاجر', en: 'Merchant', icon: 'store', buttonAr: 'دخول بوابة التاجر', buttonEn: 'Merchant portal sign-in' });
  }
  if (has('ship')) {
    if (!doors.some((d) => d.key === 'manager')) doors.push({ key: 'manager', ar: 'المستخدم', en: 'Staff', icon: 'user', buttonAr: 'دخول بوابة المستخدم', buttonEn: 'Staff portal sign-in' });
    doors.push({ key: 'receiving', ar: 'الاستلام', en: 'Receiving', icon: 'user', buttonAr: 'دخول بوابة الاستلام', buttonEn: 'Receiving portal sign-in' });
  }
  doors.push({ key: 'courier', ar: 'المندوب', en: 'Delegate', icon: 'courier', buttonAr: 'دخول بوابة المندوب', buttonEn: 'Delegate portal sign-in' });
  // Any custom role the owner built signs in through the staff door.
  return doors;
}

module.exports = {
  loginDoors, systemRoles, customRoles, assignable, all, permissionCatalogue, permissionsOf, get, create, setPermissions, rename, remove, definePermission };
