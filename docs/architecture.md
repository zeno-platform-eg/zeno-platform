# Architecture

## The one rule

**Every screen talks to `/api/v1`. Nothing in the UI layer reaches the database
or the services.**

```
browser ──► page route (view controller) ──► internalApi (loopback) ──► /api/v1 ──► service ──► db
```

- `src/api/endpoints.js` declares every endpoint with its auth level, permission,
  request fields, summary and handler. It is the only place that calls services.
- `src/routes/api.js` builds the router **and** the OpenAPI document from that
  table, so documentation cannot drift from behaviour.
- `src/routes/{public,control,app}.js` are view controllers: they hold no SQL and
  no business rules. Each one calls the API over loopback with the visitor's own
  cookie (`src/core/internalApi.js`), then renders HTML from the JSON.
- Consequence: the authentication, permission, CSRF and tenant-isolation checks
  that protect the API are exactly the checks that protect the screens. A screen
  cannot bypass them, because it has no other data path.

## Surfaces and sessions

Two independent cookies, so a tenant cookie can never be replayed on platform
administration:

| Surface | Cookie | Who | Entry |
| --- | --- | --- | --- |
| `control` | `zeno_ctl` | platform staff, Founder | `/control/login` |
| `app` | `zeno_app` | tenant members | `/app/login` |

Sessions are stored server-side; only the SHA-256 of the cookie value is kept.
Each session row carries its own CSRF token, rotated at login. When both cookies
are present, the API prefers the surface the endpoint requires (tenant endpoints
prefer `app`, platform endpoints prefer `control`).

## Authorisation

- Permissions are database rows (`role_permissions`), so the matrix is data.
- Platform roles: `super_admin` (Founder), `platform_support`, `platform_accountant`.
- Tenant roles: `owner`, `admin`, `store_manager`, `seller_owner`, `seller_staff`,
  `warehouse_manager`, `cashier`, `shipping_owner`, `shipping_manager`,
  `shipping_staff`, `delivery_agent`, `customer`.
- Every endpoint names a permission. Denials return 403 and are written to the
  audit log.

## Tenant isolation

Three layers, all server-side:

1. **Session-derived scope.** The tenant id comes from the session row. A
   `tenant_id` in a request body is never trusted; it is ignored.
2. **Endpoint guard.** Tenant endpoints require an active membership in the
   session's tenant, re-read on every request, so revoking membership ends access
   immediately.
3. **Service guard.** `rbac.assertTenantScope(ctx, tenantId)` throws on any
   mismatch, for code paths that pass a tenant id explicitly.

Tests exercise all three with real HTTP calls across two tenants.

## The Founder and tenant data

ZENO Control shows account metadata only: identity, plan, subscription, status,
usage, audit trail. Business data (sales, stock, orders, customers, suppliers)
is not exposed by any platform endpoint. Access to it requires a
**support-access grant** the tenant approves, with a purpose, an expiry, a log
and a revoke action (`src/services/supportAccess.js`).

## Security foundation

- scrypt password hashing (`N=32768, r=8, p=1`, per-password salt), constant-time
  verification; password policy rejects common passwords and the user's own name
  or email name.
- CSP, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy, Permissions-Policy,
  HSTS when HTTPS; no inline scripts.
- CSRF: session-bound double submit on authenticated pages, cookie double submit
  on public forms, `X-CSRF-Token` header on API mutations.
- Rate limiting on sign-in, registration, password setup and public API calls;
  per-account failed-login lockout.
- Idempotency keys for state-changing operations (`idempotency_keys`), returning
  the recorded response on replay and rejecting a reused key with a different
  payload.
- Audit log: actor, scope, tenant, action, entity, outcome, IP, user agent.
- Session revocation on password change; one-time tokens for account setup.

## UI layer

Arabic-first, RTL by default, English on every page via `?lang=en`. The platform
chrome uses ZENO's identity; a tenant workspace uses only the tenant's own name,
logo and colours (`--tb-*` tokens), so ZENO never dominates a customer's UI.
Motion and filtering are specified in `docs/roadmap.md` (motion system in place;
saved filters are the next increment of the same phase).

## Target production topology

PostgreSQL (row-level security per tenant) → Node/Express behind a TLS reverse
proxy (nginx or a platform load balancer) → object storage for uploads → a job
runner for reconciliation, reminders and backups. Nothing in the application
assumes a specific host.
