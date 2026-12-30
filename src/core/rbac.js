'use strict';
/**
 * Role-based access control.
 *
 * Permissions are rows in the database (role_permissions), so the platform role
 * matrix is data, not code. Enforcement always happens server-side: a route that
 * requires a permission is wrapped with requirePermission(), and a tenant route
 * additionally requires an active membership in the session's tenant.
 */
const db = require('../db');

let cache = null;
let cacheAt = 0;
const TTL_MS = 30_000;

function loadMatrix() {
  if (cache && Date.now() - cacheAt < TTL_MS) return cache;
  const rows = db.all('SELECT role_key, permission_key FROM role_permissions');
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.role_key)) map.set(row.role_key, new Set());
    map.get(row.role_key).add(row.permission_key);
  }
  cache = map;
  cacheAt = Date.now();
  return map;
}

function invalidate() {
  cache = null;
  cacheAt = 0;
  overrideCache = null;
  overrideAt = 0;
}

function permissionsForRole(roleKey) {
  const map = loadMatrix();
  return map.get(roleKey) || new Set();
}

let overrideCache = null;
let overrideAt = 0;

/** { memberId: Map(permissionKey -> allowed) } - the per-person adjustments. */
function loadOverrides() {
  if (overrideCache && Date.now() - overrideAt < TTL_MS) return overrideCache;
  const map = new Map();
  let rows = [];
  try {
    rows = db.all('SELECT member_id, permission_key, allowed FROM member_permissions');
  } catch (err) {
    rows = []; // the table arrives with its migration; before that there are no overrides
  }
  for (const row of rows) {
    if (!map.has(row.member_id)) map.set(row.member_id, new Map());
    map.get(row.member_id).set(row.permission_key, Number(row.allowed) === 1);
  }
  overrideCache = map;
  overrideAt = Date.now();
  return map;
}

/**
 * What one member can actually do: the role's set, then the person's own rows
 * applied on top - a grant adds, a refusal removes.
 */
function permissionsForMember(memberId, roleKey) {
  const base = new Set(permissionsForRole(roleKey));
  const overrides = loadOverrides().get(memberId);
  if (overrides) {
    for (const [key, allowed] of overrides) {
      if (allowed) base.add(key);
      else base.delete(key);
    }
  }
  return base;
}

/** Every action a tenant account can hold, from the permissions table itself. */
function allTenantPermissions() {
  try {
    return new Set(db.all("SELECT key FROM permissions WHERE scope = 'tenant'").map((row) => row.key));
  } catch (err) {
    return new Set();
  }
}

/**
 * Effective permission set for the current request context.
 *
 * The owner holds every action inside his own tenant, and this is the one place
 * that says so. canAction() has always answered that way, but the screens ask
 * this function (through /auth/me) and the menu is built from its answer, so a
 * tenant whose owner role rows were incomplete showed an owner a two-item
 * sidebar while every button behind it still worked. One answer, everywhere.
 */
function effectivePermissions(req) {
  if (!req || !req.user) return new Set();
  if (req.surface === 'control') {
    return req.user.isPlatform ? permissionsForRole(req.user.platformRole) : new Set();
  }
  if (req.surface === 'app' && req.membership) {
    if (isOwner(req)) return allTenantPermissions();
    return permissionsForMember(req.membership.id, req.membership.role_key);
  }
  return new Set();
}

/**
 * The owner holds every action inside his own tenant. His role carries the whole
 * catalogue, and this keeps that true when a key is added later than his role.
 */
function isOwner(req) {
  return !!(req && req.membership && req.membership.role_key === 'owner');
}

/** The current person holds one action, such as app.store.products.delete. */
function canAction(req, permission) {
  if (!req || !req.user) return false;
  if (isOwner(req)) return true;
  return effectivePermissions(req).has(permission);
}

/** Throws for a caller inside an API handler; no response shape is assumed. */
function assertAction(req, permission) {
  if (canAction(req, permission)) return true;
  const audit = require('./audit');
  try {
    audit.log(req, {
      action: 'access.denied',
      entityType: 'permission',
      entityId: permission,
      outcome: 'denied',
      meta: { permission, role: req.membership ? req.membership.role_key : req.user.platformRole }
    });
  } catch (err) {
    // the refusal stands even if the trail cannot be written
  }
  const err = new AccessError('This account does not hold that action', 403);
  err.messageAr = 'الحساب ده مش عنده صلاحية للحركة دي. كلّم مالك الحساب لو محتاجها.';
  err.code = 'permission_denied';
  throw err;
}

function can(req, permission) {
  return effectivePermissions(req).has(permission);
}

class AccessError extends Error {
  constructor(message, status = 403) {
    super(message);
    this.status = status;
    this.code = 'access_denied';
  }
}

/** Middleware: user must hold the permission, otherwise 403 + audit. */
function requirePermission(permission) {
  return function check(req, res, next) {
    if (!req.user) {
      const next_ = encodeURIComponent(req.originalUrl || '/');
      return res.redirect(req.surface === 'control' ? `/control/login?next=${next_}` : `/app/login?next=${next_}`);
    }
    if (!can(req, permission)) {
      const audit = require('./audit');
      audit.log(req, {
        action: 'access.denied',
        entityType: 'permission',
        entityId: permission,
        outcome: 'denied',
        meta: { permission, role: req.membership ? req.membership.role_key : req.user.platformRole }
      });
      return require('../views/error').send(res, 403, {
        titleAr: 'مش مسموح',
        titleEn: 'Not allowed',
        messageAr: 'الحساب ده مش عنده صلاحية للوصول للجزء ده.',
        messageEn: 'This account does not have permission to access this area.',
        code: 'permission_denied'
      });
    }
    return next();
  };
}

/** Middleware: platform staff only. */
function requirePlatformStaff(req, res, next) {
  if (!req.user || !req.user.isPlatform) {
    const next_ = encodeURIComponent(req.originalUrl || '/control');
    return res.redirect(`/control/login?next=${next_}`);
  }
  return next();
}

/** Middleware: active tenant membership required (tenant surface). */
function requireTenantMember(req, res, next) {
  if (!req.user || !req.tenant || !req.membership) {
    return res.redirect('/app/login');
  }
  return next();
}

/**
 * Tenant isolation guard used by every tenant-scoped service call.
 * The tenant id always comes from the session; a value supplied by the client is
 * only ever compared against it, never trusted.
 */
function assertTenantScope(ctx, tenantId) {
  const sessionTenant = ctx && ctx.tenantId;
  if (!sessionTenant) throw new AccessError('No tenant in session', 403);
  if (!tenantId || String(tenantId) !== String(sessionTenant)) {
    throw new AccessError('Cross-tenant access blocked', 403);
  }
  return String(tenantId);
}

module.exports = {
  loadMatrix,
  invalidate,
  permissionsForRole,
  permissionsForMember,
  effectivePermissions,
  isOwner,
  canAction,
  assertAction,
  can,
  requirePermission,
  requirePlatformStaff,
  requireTenantMember,
  assertTenantScope,
  AccessError
};
