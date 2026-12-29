'use strict';
/**
 * The people inside one tenant: who they are, what role they hold, and what each
 * one is allowed to do.
 *
 * The role is the template; `member_permissions` carries the person's own
 * adjustments on top of it. The owner's account always keeps the full set, so a
 * tenant can never lock itself out of its own workspace.
 */
const db = require('../db');
const security = require('../core/security');
const rbac = require('../core/rbac');

const OWNER_ROLE = 'owner';

/** The catalogue of things a person can be allowed to do, grouped for a screen. */
function catalogue(tenantId = null, systems = null) {
  const rows = db.all("SELECT key, category, name_ar, name_en, system FROM permissions WHERE scope = 'tenant' ORDER BY category, key")
    .filter((row) => (!tenantId || row.tenant_id === null || row.tenant_id === undefined || row.tenant_id === tenantId));
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.category)) groups.set(row.category, []);
    groups.get(row.category).push(row);
  }
  return groups;
}

function list(tenantId) {
  const rows = db.all(
    `SELECT m.id, m.role_key, m.status, m.created_at, m.updated_at,
            u.full_name, u.email, u.phone, u.username, u.last_login_at,
            r.name_ar AS role_name_ar, r.name_en AS role_name_en,
            (SELECT count(*) FROM member_permissions p WHERE p.member_id = m.id) AS overrides
       FROM tenant_members m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN roles r ON r.key = m.role_key
      WHERE m.tenant_id = ?
      ORDER BY CASE m.role_key WHEN 'owner' THEN 0 ELSE 1 END, u.full_name`,
    [tenantId]
  );
  return rows.map((row) => ({
    ...row,
    permissions: Array.from(rbac.permissionsForMember(row.id, row.role_key)).sort()
  }));
}

function get(tenantId, memberId) {
  const row = db.get(
    `SELECT m.*, u.full_name, u.email, u.last_login_at, r.name_ar AS role_name_ar, r.name_en AS role_name_en
       FROM tenant_members m JOIN users u ON u.id = m.user_id LEFT JOIN roles r ON r.key = m.role_key
      WHERE m.id = ? AND m.tenant_id = ?`,
    [memberId, tenantId]
  );
  if (!row) return null;
  const roleSet = rbac.permissionsForRole(row.role_key);
  const effective = rbac.permissionsForMember(row.id, row.role_key);
  const overrides = new Map(
    db.all('SELECT permission_key, allowed FROM member_permissions WHERE member_id = ?', [row.id]).map((p) => [p.permission_key, Number(p.allowed) === 1])
  );
  return { member: row, roleSet, effective, overrides };
}

function activeOwners(tenantId) {
  return db.all(
    "SELECT m.id FROM tenant_members m WHERE m.tenant_id = ? AND m.role_key = 'owner' AND m.status = 'active'",
    [tenantId]
  );
}

/**
 * Replace one person's adjustments. `wanted` is the full set of permissions the
 * owner ticked; anything the role already gives and is not ticked becomes an
 * explicit refusal, anything extra becomes an explicit grant.
 */
function setPermissions({ tenantId, memberId, wanted = [], actorId = null }) {
  const current = get(tenantId, memberId);
  if (!current) throw new Error('العضو مش موجود في الحساب ده');
  if (current.member.role_key === OWNER_ROLE) {
    throw new Error('صلاحيات المالك ثابتة بالكامل ومش بتتعدل');
  }
  const valid = new Set(db.all("SELECT key FROM permissions WHERE scope = 'tenant'").map((r) => r.key));
  const ticked = new Set(wanted.filter((key) => valid.has(key)));
  const now = new Date().toISOString();
  db.run('DELETE FROM member_permissions WHERE member_id = ?', [memberId]);
  for (const key of valid) {
    const roleHas = current.roleSet.has(key);
    const personHas = ticked.has(key);
    if (roleHas === personHas) continue;
    db.run('INSERT INTO member_permissions (member_id, permission_key, allowed, updated_at) VALUES (?, ?, ?, ?)', [
      memberId,
      key,
      personHas ? 1 : 0,
      now
    ]);
  }
  db.run('UPDATE tenant_members SET updated_at = ? WHERE id = ?', [now, memberId]);
  rbac.invalidate();
  return get(tenantId, memberId);
}

/** Move a person to another role, clearing their personal adjustments. */
function setRole({ tenantId, memberId, roleKey }) {
  const member = db.get('SELECT * FROM tenant_members WHERE id = ? AND tenant_id = ?', [memberId, tenantId]);
  if (!member) throw new Error('العضو مش موجود في الحساب ده');
  const role = db.get("SELECT * FROM roles WHERE key = ? AND scope = 'tenant'", [roleKey]);
  if (!role) throw new Error('الدور مش معروف');
  if (member.role_key === OWNER_ROLE && roleKey !== OWNER_ROLE) {
    const owners = activeOwners(tenantId).filter((row) => row.id !== memberId);
    if (!owners.length) throw new Error('الحساب لازم يفضل فيه مالك واحد على الأقل');
  }
  const now = new Date().toISOString();
  db.run('UPDATE tenant_members SET role_key = ?, updated_at = ? WHERE id = ?', [roleKey, now, memberId]);
  db.run('DELETE FROM member_permissions WHERE member_id = ?', [memberId]);
  rbac.invalidate();
  return true;
}

function setStatus({ tenantId, memberId, status }) {
  const next = status === 'active' ? 'active' : 'disabled';
  const member = db.get('SELECT * FROM tenant_members WHERE id = ? AND tenant_id = ?', [memberId, tenantId]);
  if (!member) throw new Error('العضو مش موجود في الحساب ده');
  if (next !== 'active' && member.role_key === OWNER_ROLE) {
    const owners = activeOwners(tenantId).filter((row) => row.id !== memberId);
    if (!owners.length) throw new Error('مينفعش تقفل حساب المالك الوحيد');
  }
  db.run('UPDATE tenant_members SET status = ?, updated_at = ? WHERE id = ?', [next, new Date().toISOString(), memberId]);
  return next;
}

function remove({ tenantId, memberId }) {
  const member = db.get('SELECT * FROM tenant_members WHERE id = ? AND tenant_id = ?', [memberId, tenantId]);
  if (!member) throw new Error('العضو مش موجود في الحساب ده');
  if (member.role_key === OWNER_ROLE) {
    const owners = activeOwners(tenantId).filter((row) => row.id !== memberId);
    if (!owners.length) throw new Error('مينفعش تشيل المالك الوحيد للحساب');
  }
  db.run('DELETE FROM member_permissions WHERE member_id = ?', [memberId]);
  db.run('DELETE FROM tenant_members WHERE id = ?', [memberId]);
  rbac.invalidate();
  return true;
}

module.exports = { catalogue, list, get, setPermissions, setRole, setStatus, remove, activeOwners };
