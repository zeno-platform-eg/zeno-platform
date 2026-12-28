-- ZENO — Phase 1 schema (platform, identity, tenancy, registration, plans,
-- subscriptions, trials, branding, audit, notifications).
-- Portable SQL: every table carries an explicit primary key and timestamps,
-- foreign keys are declared, and no engine-specific syntax beyond SQLite
-- defaults is used. The PostgreSQL target (with Row Level Security policies)
-- is documented in docs/database.md and shipped in db/postgres/schema.sql.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version    TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- ── Identity: roles and permissions ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS roles (
  key       TEXT PRIMARY KEY,
  scope     TEXT NOT NULL CHECK (scope IN ('platform', 'tenant')),
  name_ar   TEXT NOT NULL,
  name_en   TEXT NOT NULL,
  is_system INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS permissions (
  key      TEXT PRIMARY KEY,
  scope    TEXT NOT NULL CHECK (scope IN ('platform', 'tenant')),
  category TEXT NOT NULL,
  name_ar  TEXT NOT NULL,
  name_en  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_key       TEXT NOT NULL REFERENCES roles(key) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES permissions(key) ON DELETE CASCADE,
  PRIMARY KEY (role_key, permission_key)
);

-- ── Users ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id                 TEXT PRIMARY KEY,
  email              TEXT NOT NULL,
  email_normalized   TEXT NOT NULL UNIQUE,
  phone              TEXT,
  full_name          TEXT NOT NULL,
  password_hash      TEXT,
  status             TEXT NOT NULL DEFAULT 'active'
                     CHECK (status IN ('pending', 'active', 'suspended', 'disabled')),
  is_platform        INTEGER NOT NULL DEFAULT 0,
  platform_role      TEXT REFERENCES roles(key),
  locale             TEXT NOT NULL DEFAULT 'ar' CHECK (locale IN ('ar', 'en')),
  title              TEXT,
  email_verified_at  TEXT,
  phone_verified_at  TEXT,
  mfa_enabled        INTEGER NOT NULL DEFAULT 0,
  mfa_secret_enc     TEXT,
  failed_login_count INTEGER NOT NULL DEFAULT 0,
  locked_until       TEXT,
  last_login_at      TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_platform ON users(is_platform, platform_role);

-- ── Tenants ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tenants (
  id                   TEXT PRIMARY KEY,
  slug                 TEXT NOT NULL UNIQUE,
  name                 TEXT NOT NULL,
  legal_name           TEXT,
  status               TEXT NOT NULL DEFAULT 'active'
                       CHECK (status IN ('pending', 'active', 'suspended', 'closed')),
  business_activity    TEXT,
  business_description TEXT,
  country              TEXT NOT NULL DEFAULT 'EG',
  city                 TEXT,
  owner_user_id        TEXT REFERENCES users(id),
  access_url           TEXT,
  notes                TEXT,
  created_at           TEXT NOT NULL,
  activated_at         TEXT,
  suspended_at         TEXT,
  updated_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tenants_status ON tenants(status);

CREATE TABLE IF NOT EXISTS tenant_members (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_key   TEXT NOT NULL REFERENCES roles(key),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_tenant_members_tenant ON tenant_members(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_members_user ON tenant_members(user_id);

-- ── Sessions ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  surface      TEXT NOT NULL CHECK (surface IN ('control', 'app')),
  tenant_id    TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  csrf_token   TEXT NOT NULL,
  ip           TEXT,
  user_agent   TEXT,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, surface);

-- ── Audit log ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_logs (
  id            TEXT PRIMARY KEY,
  ts            TEXT NOT NULL,
  actor_user_id TEXT,
  actor_label   TEXT,
  actor_scope   TEXT,
  tenant_id     TEXT,
  action        TEXT NOT NULL,
  entity_type   TEXT,
  entity_id     TEXT,
  outcome       TEXT NOT NULL DEFAULT 'ok' CHECK (outcome IN ('ok', 'denied', 'failed')),
  ip            TEXT,
  user_agent    TEXT,
  meta_json     TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(ts);
CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_logs(tenant_id, ts);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_user_id, ts);

-- ── Registration requests ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS registration_requests (
  id                   TEXT PRIMARY KEY,
  reference            TEXT NOT NULL UNIQUE,
  full_name            TEXT NOT NULL,
  company_name         TEXT NOT NULL,
  email                TEXT NOT NULL,
  email_normalized     TEXT NOT NULL,
  phone                TEXT NOT NULL,
  password_hash        TEXT NOT NULL,
  business_activity    TEXT NOT NULL,
  requested_system     TEXT NOT NULL,
  country              TEXT NOT NULL,
  city                 TEXT NOT NULL,
  business_description TEXT,
  terms_accepted_at    TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'info_requested', 'approved', 'rejected', 'withdrawn')),
  review_note          TEXT,
  reviewed_by          TEXT REFERENCES users(id),
  reviewed_at          TEXT,
  tenant_id            TEXT REFERENCES tenants(id),
  source_ip            TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reg_status ON registration_requests(status, created_at);
CREATE INDEX IF NOT EXISTS idx_reg_email ON registration_requests(email_normalized);

-- ── Plans, features, entitlements ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS features (
  key      TEXT PRIMARY KEY,
  unit     TEXT NOT NULL DEFAULT 'count' CHECK (unit IN ('count', 'bool', 'text')),
  category TEXT NOT NULL,
  name_ar  TEXT NOT NULL,
  name_en  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plans (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_ar       TEXT NOT NULL,
  name_en       TEXT NOT NULL,
  system        TEXT NOT NULL
                CHECK (system IN ('store', 'seller', 'ship', 'business', 'business_pro', 'enterprise')),
  tier          TEXT NOT NULL,
  price_monthly INTEGER NOT NULL,
  price_annual  INTEGER NOT NULL,
  currency      TEXT NOT NULL DEFAULT 'EGP',
  is_active     INTEGER NOT NULL DEFAULT 1,
  is_composite  INTEGER NOT NULL DEFAULT 0,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_features (
  plan_id     TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  feature_key TEXT NOT NULL REFERENCES features(key) ON DELETE CASCADE,
  enabled     INTEGER NOT NULL DEFAULT 1,
  limit_value TEXT,
  PRIMARY KEY (plan_id, feature_key)
);

CREATE TABLE IF NOT EXISTS plan_includes (
  plan_id        TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  included_plan  TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  PRIMARY KEY (plan_id, included_plan)
);

-- ── Subscriptions and trials ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS subscriptions (
  id                 TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id            TEXT NOT NULL REFERENCES plans(id),
  status             TEXT NOT NULL
                     CHECK (status IN ('pending', 'trial', 'active', 'past_due', 'suspended', 'expired', 'cancelled')),
  billing_cycle      TEXT NOT NULL DEFAULT 'monthly'
                     CHECK (billing_cycle IN ('monthly', 'annual', 'none')),
  price_amount       INTEGER NOT NULL DEFAULT 0,
  currency           TEXT NOT NULL DEFAULT 'EGP',
  is_custom_price    INTEGER NOT NULL DEFAULT 0,
  trial_started_at   TEXT,
  trial_ends_at      TEXT,
  started_at         TEXT,
  current_period_end TEXT,
  cancel_at          TEXT,
  created_by         TEXT REFERENCES users(id),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sub_tenant ON subscriptions(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_sub_trial_end ON subscriptions(status, trial_ends_at);

CREATE TABLE IF NOT EXISTS subscription_events (
  id              TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  tenant_id       TEXT NOT NULL,
  event           TEXT NOT NULL,
  from_status     TEXT,
  to_status       TEXT,
  actor_user_id   TEXT,
  note            TEXT,
  meta_json       TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subevent_tenant ON subscription_events(tenant_id, created_at);

-- ── Branding (platform identity vs. independent tenant identity) ───────────
CREATE TABLE IF NOT EXISTS platform_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS tenant_branding (
  tenant_id        TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  display_name     TEXT NOT NULL,
  logo_url         TEXT,
  color_primary    TEXT NOT NULL DEFAULT '#0F2A47',
  color_secondary  TEXT NOT NULL DEFAULT '#1B6BFF',
  color_accent     TEXT NOT NULL DEFAULT '#22D3EE',
  invoice_header   TEXT,
  contact_email    TEXT,
  contact_phone    TEXT,
  address          TEXT,
  custom_domain    TEXT,
  domain_status    TEXT NOT NULL DEFAULT 'none'
                   CHECK (domain_status IN ('none', 'pending_dns', 'verified')),
  updated_at       TEXT NOT NULL,
  updated_by       TEXT
);

-- ── Notifications and templates ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notification_templates (
  key      TEXT NOT NULL,
  locale   TEXT NOT NULL CHECK (locale IN ('ar', 'en')),
  title    TEXT NOT NULL,
  body     TEXT NOT NULL,
  PRIMARY KEY (key, locale)
);

CREATE TABLE IF NOT EXISTS notifications (
  id            TEXT PRIMARY KEY,
  user_id       TEXT REFERENCES users(id) ON DELETE CASCADE,
  tenant_id     TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  audience      TEXT NOT NULL DEFAULT 'user'
                CHECK (audience IN ('user', 'tenant', 'platform')),
  template_key  TEXT NOT NULL,
  locale        TEXT NOT NULL DEFAULT 'ar',
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  channel       TEXT NOT NULL DEFAULT 'in_app'
                CHECK (channel IN ('in_app', 'email', 'sms', 'whatsapp')),
  status        TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'sent', 'failed', 'read')),
  error_message TEXT,
  read_at       TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notif_tenant ON notifications(tenant_id, created_at);

-- ── One-time tokens (account setup / password reset) ───────────────────────
CREATE TABLE IF NOT EXISTS one_time_tokens (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('account_setup', 'password_reset')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT
);

-- ── Support access consent (security foundation, §6) ───────────────────────
CREATE TABLE IF NOT EXISTS support_access_grants (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  granted_by     TEXT NOT NULL REFERENCES users(id),
  grantee_user_id TEXT NOT NULL REFERENCES users(id),
  purpose        TEXT NOT NULL,
  scope          TEXT NOT NULL DEFAULT 'read_only'
                 CHECK (scope IN ('read_only', 'read_write')),
  status         TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'active', 'expired', 'revoked')),
  expires_at     TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  revoked_at     TEXT,
  revoked_by     TEXT
);
CREATE INDEX IF NOT EXISTS idx_support_grant_tenant ON support_access_grants(tenant_id, status);
