# Database

## Engine

This environment has no PostgreSQL server, so the application runs on SQLite via
`node:sqlite` with WAL, `foreign_keys=ON` and a busy timeout. Every statement goes
through `src/db/index.js`; migrations live in `src/db/migrations/*.sql` and are
applied in filename order inside a transaction, recorded in `schema_migrations`.

## Tables (Phase 1–4)

Identity and platform
- `users` — one table for platform staff and tenant members; `is_platform`,
  `platform_role`, `status`, scrypt hash, lockout counters, MFA columns reserved.
- `roles`, `permissions`, `role_permissions` — the permission matrix as data.
- `sessions` — server-side sessions, `surface` (`control` | `app`), hashed token,
  per-session CSRF token, tenant scope, expiry, revocation.
- `audit_logs` — append-only: actor, scope, tenant, action, entity, outcome, IP, UA.
- `one_time_tokens` — account setup and password reset, hashed, single use.
- `idempotency_keys` — replay-safe responses for state-changing API operations.
- `support_access_grants` — tenant-approved, time-boxed, revocable support access.
- `platform_settings` — every Founder-editable rule (brand, trial policy, security).

Tenancy and subscriptions
- `tenants` — slug, name, status, activity, owner, access URL, timestamps.
- `tenant_members` — user ↔ tenant with role and status (unique per pair).
- `tenant_branding` — display name, logo, three colours, invoice header, contacts,
  custom domain and domain status. One row per tenant; ZENO branding never writes here.
- `plans`, `features`, `plan_features`, `plan_includes` — the pricing engine.
- `subscriptions`, `subscription_events` — status, cycle, recorded price, trial
  window, period end, and a full event history.
- `registration_requests` — the review queue; becomes a tenant only on approval.
- `notifications`, `notification_templates` — in-app delivery plus queued email rows.

Billing (migration 006)
- `platform_invoices`, `invoice_items` — platform → tenant invoices with line items.
- `payments` — declared bank/cash transfers; only a Founder/accountant confirmation
  moves a payment to `confirmed`, and only that activates a paid subscription.
- `plan_changes` — upgrade quotes with proration and scheduled downgrades.
- `trial_claims` — one trial per phone number and per email domain.

ZENO Store (migration 007)
- `store_settings` — one store per tenant: name, public slug, contact details,
  shipping fee, free-shipping threshold, COD flag, publish state, policies, theme.
- `categories`, `products`, `product_variants` — catalogue; every row carries
  `tenant_id` and a unique SKU per tenant.
- `store_customers` — buyers created at checkout, unique per tenant and phone.
- `carts`, `cart_items` — server-side carts keyed by a random token, scoped to
  one store.
- `orders`, `order_items`, `order_status_history` — order totals are computed and
  stored server-side; status changes are appended to the history; cancelling an
  order returns its quantities to stock.
- `coupons`, `reviews` — percentage/fixed coupons with limits and usage counts,
  and product reviews with a 1–5 rating.

Later phases add the Seller/POS, Ship, printing and integration tables named in §17
of the specification. They are intentionally not created before their phase so no
empty table pretends to be a feature.

## Tenant scoping

Every tenant-owned row carries `tenant_id`. The application never accepts a tenant
id from a request body; it comes from the session row (see `docs/architecture.md`).
Queries that touch tenant data are written in the service layer, which is reachable
only from `/api/v1`.

## PostgreSQL target (production)

1. Translate `src/db/migrations/*.sql` to PostgreSQL types (`text` → `text`,
   `integer` → `integer`, timestamps → `timestamptz`, ids → `uuid`/`text`).
2. Enable RLS on every tenant-owned table:

```sql
ALTER TABLE tenant_branding ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_branding
  USING (tenant_id = current_setting('app.tenant_id', true)::text)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::text);
```

3. The connection pool sets `app.tenant_id` per request inside a transaction, so a
   missing or wrong value returns zero rows instead of another tenant's data.
4. Platform access uses a separate role with no RLS bypass, and the platform
   metadata views expose only columns listed in §6 of the specification.
5. Keep the application-level guards: RLS is a second wall, not a replacement.

## Backup and restore

`sqlite3 data/zeno.db ".backup 'backup-$(date +%F).db'"` (or `pg_dump` in
production). Restore test: restore into a scratch database, run `npm run migrate`
to confirm the schema version, then start the app against it and check `/health`
and the control dashboard. A backup is not "valid" until that restore test has run.
