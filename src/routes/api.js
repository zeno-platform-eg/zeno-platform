'use strict';
/**
 * API v1 router. Registered from src/api/endpoints.js — the router, the
 * middleware chain and the OpenAPI document are all generated from that single
 * table, so a screen can only reach data through an endpoint that is declared
 * with its auth level and permission.
 */
const express = require('express');
const crypto = require('node:crypto');
const db = require('../db');
const config = require('../config');
const security = require('../core/security');
const sessions = require('../core/sessions');
const assertions = require('../core/requestAssertion');
const rbac = require('../core/rbac');
const audit = require('../core/audit');
const { endpoints, ApiError } = require('../api/endpoints');

const router = express.Router();

function errorBody(status, code, message, messageAr, extra = {}) {
  return { error: { status, code, message, message_ar: messageAr || message, ...extra } };
}

/**
 * Is the assertion still true, right now?
 *
 * The signed assertion says who the caller is; this says whether they may still
 * be that person. It is one query, and it answers everything the full session
 * resolution refuses: a revoked session, an expired one, a user who is no longer
 * active, a closed tenant, a membership that was switched off. Read at the
 * moment of the call, so a revocation is felt on the next request rather than
 * when the assertion runs out.
 *
 * Courier sessions are not covered here (a courier row lives in the merchant's
 * own database), so they never take the assertion path and are resolved exactly
 * as they always were.
 */
function stillCurrent(identity) {
  if (identity.surface !== 'control' && identity.surface !== 'app') return false;
  const row = db.get(
    `SELECT s.revoked_at, s.expires_at, s.created_at, s.last_seen_at, s.tenant_id,
            u.status AS user_status,
            t.status AS tenant_status,
            m.status AS member_status
       FROM sessions s
       LEFT JOIN users u ON u.id = s.user_id
       LEFT JOIN tenants t ON t.id = s.tenant_id
       LEFT JOIN tenant_members m ON m.tenant_id = s.tenant_id AND m.user_id = s.user_id
      WHERE s.id = ? AND s.surface = ?`,
    [identity.session.id, identity.surface]
  );
  if (!row) return false;
  if (row.revoked_at) return false;
  if (new Date(row.expires_at).getTime() < Date.now()) return false;
  if (sessions.expiredByAge(row)) return false;
  if (row.user_status !== 'active') return false;
  if (identity.surface === 'app' && row.tenant_id) {
    if (!row.tenant_status || row.tenant_status === 'closed') return false;
    if (row.member_status !== 'active') return false;
    if (!identity.tenant || identity.tenant.id !== row.tenant_id) return false;
  }
  return true;
}

function authenticate(req, preferred = ['control', 'app']) {
  const cookies = sessions.parseCookies(req.headers.cookie);
  const order = [...new Set([...preferred, 'control', 'app', 'courier'])];
  for (const surface of order) {
    const token = cookies[sessions.COOKIE_NAMES[surface]];
    if (!token) continue;
    // This server rendered the page that is calling, and it signed who is
    // signed in: take that answer instead of reading the same rows again. A
    // missing, stale or foreign assertion falls through to the database.
    const claimed = assertions.verify(req.headers[assertions.HEADER], token);
    if (claimed && claimed.surface === surface && stillCurrent(claimed)) return claimed;
    const row = db.get(
      `SELECT s.*, u.status AS user_status, u.full_name, u.email, u.is_platform, u.platform_role, u.locale, u.title
         FROM sessions s
         LEFT JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.surface = ?`,
      [security.sha256(token), surface]
    );
    if (!row || row.revoked_at) continue;
    if (new Date(row.expires_at).getTime() < Date.now()) continue;
    if (sessions.expiredByAge(row)) continue;
    if (surface === 'courier') {
      // Read through the router with the session's tenant: a merchant who keeps
      // his own database keeps his couriers there too.
      const courier = row.courier_id
        ? db.get('SELECT id, name, phone, login_status FROM couriers WHERE id = ? AND tenant_id = ?', [row.courier_id, row.tenant_id])
        : null;
      row.courier_name = courier ? courier.name : null;
      row.courier_phone = courier ? courier.phone : null;
      row.courier_status = courier ? courier.login_status : null;
      if (!row.courier_id || row.courier_status !== 'active') continue;
      const tenant = row.tenant_id ? db.get('SELECT * FROM tenants WHERE id = ?', [row.tenant_id]) : null;
      if (!tenant || tenant.status === 'closed') continue;
      return {
        surface,
        session: { id: row.id, csrfToken: row.csrf_token, tenantId: row.tenant_id, courierId: row.courier_id },
        user: null,
        courier: { id: row.courier_id, name: row.courier_name, phone: row.courier_phone, tenantId: row.tenant_id },
        tenant
      };
    }
    if (row.user_status !== 'active') continue;
    const ctx = {
      surface,
      session: { id: row.id, csrfToken: row.csrf_token, tenantId: row.tenant_id },
      user: {
        id: row.user_id,
        email: row.email,
        fullName: row.full_name,
        isPlatform: !!row.is_platform,
        platformRole: row.platform_role,
        locale: row.locale,
        title: row.title
      }
    };
    if (surface === 'app' && row.tenant_id) {
      ctx.tenant = db.get('SELECT * FROM tenants WHERE id = ?', [row.tenant_id]);
      ctx.membership = db.get('SELECT * FROM tenant_members WHERE tenant_id = ? AND user_id = ? AND status = ?', [
        row.tenant_id,
        row.user_id,
        'active'
      ]);
      if (!ctx.membership) continue;
      if (!ctx.tenant || ctx.tenant.status === 'closed') continue;
    }
    return ctx;
  }
  return null;
}

function requestHash(req) {
  return crypto
    .createHash('sha256')
    .update(`${req.method} ${req.originalUrl} ${JSON.stringify(req.body || {})}`)
    .digest('hex');
}

function idempotencyScope(ctx) {
  if (ctx.courier) return `courier:${ctx.courier.id}`;
  if (!ctx.user) return `public:${ctx.req.ip}`;
  return `user:${ctx.user.id}:${ctx.tenant ? ctx.tenant.id : 'platform'}`;
}

function register(endpoint) {
  const handler = async (req, res, next) => {
    try {
      const ctx = {
        req,
        res,
        params: req.params,
        query: req.query,
        body: req.body && typeof req.body === 'object' ? req.body : {},
        user: null,
        courier: null,
        session: null,
        surface: null,
        tenant: null,
        membership: null
      };

      if (endpoint.auth !== 'public') {
        // A page controller says which surface it is: a founder holding both a
        // Control cookie and a client's workspace cookie was answered as Control
        // on every workspace screen, which is how impersonation showed him his
        // own identity and his own permissions inside the client's account.
        const asked = String(req.headers['x-zeno-surface'] || '');
        // The browser's own requests carry no header, but they do say where they
        // came from: a fetch made by a workspace page has a workspace referrer.
        // Without this a founder holding both cookies reads his own identity from
        // inside a client's account the moment anything in the page asks.
        let fromReferer = null;
        try {
          const ref = req.headers.referer ? new URL(String(req.headers.referer)).pathname : '';
          if (ref.startsWith('/app')) fromReferer = 'app';
          else if (ref.startsWith('/control')) fromReferer = 'control';
          else if (ref.startsWith('/ship') || ref.startsWith('/courier')) fromReferer = 'courier';
        } catch (err) {
          fromReferer = null;
        }
        const surfaceHint = asked === 'app' || asked === 'control' || asked === 'courier' ? asked : fromReferer;
        const preferred =
          endpoint.auth === 'tenant'
            ? ['app']
            : endpoint.auth === 'platform'
              ? ['control']
              : endpoint.auth === 'courier'
                ? ['courier']
                : surfaceHint
                  ? [surfaceHint, ...(surfaceHint === 'control' ? ['app'] : ['control'])]
                  : ['control', 'app'];
        const authenticated = authenticate(req, preferred);
        if (!authenticated) throw new ApiError(401, 'unauthenticated', 'Authentication required', 'مطلوب تسجيل الدخول');
        Object.assign(ctx, authenticated);
        req.user = ctx.user;
        req.session = ctx.session;
        req.surface = ctx.surface;
        req.tenant = ctx.tenant;
        req.membership = ctx.membership;

        if (endpoint.auth === 'platform' && !ctx.user.isPlatform) {
          throw new ApiError(403, 'permission_denied', 'Platform access required', 'الوصول لفريق المنصة فقط');
        }
        if (endpoint.auth === 'platform' && ctx.surface !== 'control') {
          throw new ApiError(403, 'wrong_surface', 'Use the ZENO Control session', 'استخدم جلسة ZENO Control');
        }
        if (endpoint.auth === 'courier' && (ctx.surface !== 'courier' || !ctx.courier)) {
          throw new ApiError(403, 'courier_required', 'A courier session is required', 'مطلوب جلسة مندوب');
        }
        if (endpoint.auth === 'tenant' && (!ctx.tenant || !ctx.membership)) {
          throw new ApiError(403, 'tenant_required', 'A workspace session is required', 'مطلوب جلسة مساحة عمل');
        }
        if (endpoint.permission && !rbac.can(req, endpoint.permission)) {
          audit.log(req, {
            action: 'access.denied',
            entityType: 'permission',
            entityId: endpoint.permission,
            outcome: 'denied'
          });
          throw new ApiError(403, 'permission_denied', 'Permission denied', 'مش مسموح');
        }
        if (endpoint.csrf && req.method !== 'GET') {
          const provided = String(req.headers['x-csrf-token'] || '');
          if (!provided || !security.safeEqual(provided, ctx.session.csrfToken)) {
            throw new ApiError(403, 'csrf', 'Invalid CSRF token', 'رمز CSRF غير صحيح');
          }
        }
      }

      // Idempotency: a repeated Idempotency-Key returns the recorded response
      // instead of performing the operation twice.
      const idemKey = String(req.headers['idempotency-key'] || '');
      const scope = idempotencyScope(ctx);
      if (idemKey && req.method !== 'GET') {
        if (idemKey.length < 8 || idemKey.length > 200) {
          throw new ApiError(400, 'invalid_idempotency_key', 'Idempotency-Key must be 8-200 characters', 'مفتاح التكرار غير صحيح');
        }
        const existing = db.get('SELECT * FROM idempotency_keys WHERE scope = ? AND endpoint = ? AND key = ?', [
          scope,
          `${endpoint.method} ${endpoint.path}`,
          idemKey
        ]);
        if (existing) {
          if (existing.request_hash !== requestHash(req)) {
            throw new ApiError(409, 'idempotency_conflict', 'This key was used with a different request', 'المفتاح ده استُخدم بطلب مختلف');
          }
          res.setHeader('Idempotent-Replay', 'true');
          return res.status(existing.status_code).json(JSON.parse(existing.response_json));
        }
      }

      const result = await endpoint.handler(ctx);

      if (idemKey && req.method !== 'GET') {
        db.run(
          `INSERT INTO idempotency_keys (id, scope, endpoint, key, request_hash, status_code, response_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(scope, endpoint, key) DO NOTHING`,
          [
            security.randomId('idem'),
            scope,
            `${endpoint.method} ${endpoint.path}`,
            idemKey,
            requestHash(req),
            result.status,
            JSON.stringify(result.body),
            new Date().toISOString()
          ]
        );
      }

      if (result.clearSession) sessions.clearSessionCookie(res, result.clearSession);
      res.status(result.status).json(result.body);
    } catch (err) {
      if (err instanceof ApiError) {
        return res.status(err.status).json(errorBody(err.status, err.code, err.message, err.messageAr, err.extra));
      }
      console.error(`[zeno] api error ${endpoint.method} ${endpoint.path}:`, err && err.stack ? err.stack : err);
      return res.status(500).json(errorBody(500, 'internal_error', 'Unexpected error', 'حصل خطأ غير متوقع'));
    }
  };
  router[endpoint.method.toLowerCase()](endpoint.path, handler);
}

router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// More specific paths first so /plans/catalog is not captured by /plans/:code.
const ordered = [...endpoints].sort((a, b) => {
  const depth = (p) => p.split('/').length;
  if (depth(b.path) !== depth(a.path)) return depth(b.path) - depth(a.path);
  // At the same depth a literal segment beats a parameter: /plans/catalog is the
  // catalogue, not a plan called "catalog". Comparing the strings alone put
  // ':code' first (':' sorts before letters), and every «الحدود» link opened a
  // plan that does not exist.
  const params = (p) => (p.match(/:/g) || []).length;
  if (params(a.path) !== params(b.path)) return params(a.path) - params(b.path);
  return a.path.localeCompare(b.path);
});
ordered.forEach(register);

/** OpenAPI 3.1 document generated from the endpoint table. */
function openApiDocument() {
  const paths = {};
  for (const endpoint of endpoints) {
    const path = endpoint.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    if (!paths[path]) paths[path] = {};
    const parameters = (endpoint.query || []).map((name) => ({
      name,
      in: 'query',
      required: false,
      schema: { type: 'string' }
    }));
    const pathParams = [...endpoint.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => ({
      name: m[1],
      in: 'path',
      required: true,
      schema: { type: 'string' }
    }));
    const operation = {
      summary: endpoint.summary,
      tags: endpoint.tags || [],
      parameters: [...pathParams, ...parameters],
      security:
        endpoint.auth === 'public'
          ? []
          : [{ sessionCookie: [] }, ...(endpoint.csrf ? [{ csrfHeader: [] }] : [])],
      responses: {
        200: { description: 'Success' },
        401: { description: 'Authentication required' },
        403: { description: 'Permission denied or CSRF failure' },
        422: { description: 'Validation failed' },
        429: { description: 'Rate limited' }
      }
    };
    if (endpoint.body) {
      operation.requestBody = {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: Object.fromEntries(Object.entries(endpoint.body).map(([k, v]) => [k, { type: 'string', description: v }]))
            }
          }
        }
      };
    }
    if (endpoint.idempotent) {
      operation.parameters.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: false,
        description: 'Repeat-safe key for money and state-changing operations'
      });
    }
    paths[path][endpoint.method.toLowerCase()] = operation;
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'ZENO API',
      version: '1.0.0',
      description:
        'The only data surface of the ZENO platform. Session-cookie authentication; mutations require the X-CSRF-Token header. Tenant routes are always scoped to the session tenant.'
    },
    servers: [{ url: `${config.publicBaseUrl}/api/v1` }],
    tags: [...new Set(endpoints.flatMap((e) => e.tags || []))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        sessionCookie: { type: 'apiKey', in: 'cookie', name: 'zeno_ctl / zeno_app' },
        csrfHeader: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' }
      }
    }
  };
}

router.get('/openapi.json', (req, res) => res.json(openApiDocument()));

router.get('/docs', (req, res) => {
  const doc = openApiDocument();
  const rows = [];
  for (const [path, methods] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(methods)) {
      rows.push(
        `<tr><td class="mono">${method.toUpperCase()}</td><td class="mono">/api/v1${path}</td><td>${op.summary || ''}</td><td class="muted">${(op.tags || []).join(', ')}</td><td class="muted">${op.security.length ? (op.security.length > 1 ? 'session + CSRF' : 'session') : 'public'}</td></tr>`
      );
    }
  }
  res.type('html').send(`<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><title>ZENO API v1</title>
<link rel="stylesheet" href="/assets/styles.css"></head><body style="padding:32px;background:#f4f7fb">
<div style="max-width:1100px;margin:0 auto">
<h1>ZENO API v1</h1>
<p class="muted">Every screen on this platform reads and writes through these endpoints. Session-cookie authentication; mutations require <code>X-CSRF-Token</code> from <code>GET /auth/me</code>. Mutations marked idempotent accept an <code>Idempotency-Key</code> header.</p>
<div class="panel"><table class="table"><thead><tr><th>Method</th><th>Path</th><th>Summary</th><th>Tag</th><th>Auth</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
<p><a href="/api/v1/openapi.json">OpenAPI 3.1 document</a></p>
</div></body></html>`);
});

router.use((req, res) => res.status(404).json(errorBody(404, 'not_found', 'Unknown endpoint', 'المسار غير موجود')));

module.exports = router;
