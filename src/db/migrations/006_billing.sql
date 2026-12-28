-- Phase 3: billing, manual payments, plan changes and trial-abuse prevention.
-- No online payment provider is integrated. A paid subscription activates only
-- after an authorised platform user confirms a real payment (§19).

CREATE TABLE IF NOT EXISTS platform_invoices (
  id              TEXT PRIMARY KEY,
  number          TEXT NOT NULL UNIQUE,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id TEXT REFERENCES subscriptions(id),
  plan_id         TEXT REFERENCES plans(id),
  kind            TEXT NOT NULL DEFAULT 'subscription'
                  CHECK (kind IN ('subscription', 'upgrade', 'renewal', 'manual')),
  billing_cycle   TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual', 'none')),
  currency        TEXT NOT NULL DEFAULT 'EGP',
  subtotal        INTEGER NOT NULL DEFAULT 0,
  discount        INTEGER NOT NULL DEFAULT 0,
  total           INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'open'
                  CHECK (status IN ('draft', 'open', 'paid', 'void', 'refunded')),
  issued_at       TEXT NOT NULL,
  due_at          TEXT,
  paid_at         TEXT,
  notes           TEXT,
  created_by      TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invoices_tenant ON platform_invoices(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON platform_invoices(status, created_at);

CREATE TABLE IF NOT EXISTS invoice_items (
  id            TEXT PRIMARY KEY,
  invoice_id    TEXT NOT NULL REFERENCES platform_invoices(id) ON DELETE CASCADE,
  description   TEXT NOT NULL,
  quantity      INTEGER NOT NULL DEFAULT 1,
  unit_amount   INTEGER NOT NULL DEFAULT 0,
  amount        INTEGER NOT NULL DEFAULT 0,
  sort_order    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_invoice_items ON invoice_items(invoice_id);

CREATE TABLE IF NOT EXISTS payments (
  id               TEXT PRIMARY KEY,
  invoice_id       TEXT NOT NULL REFERENCES platform_invoices(id) ON DELETE CASCADE,
  tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  method           TEXT NOT NULL
                   CHECK (method IN ('manual_bank_transfer', 'cash', 'online_provider')),
  reference        TEXT,
  amount           INTEGER NOT NULL,
  currency         TEXT NOT NULL DEFAULT 'EGP',
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'confirmed', 'rejected', 'refunded')),
  declared_by      TEXT,
  declared_at      TEXT,
  confirmed_by     TEXT,
  confirmed_at     TEXT,
  rejection_reason TEXT,
  note             TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_payments_tenant ON payments(tenant_id, created_at);

CREATE TABLE IF NOT EXISTS plan_changes (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id   TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  from_plan_id      TEXT REFERENCES plans(id),
  to_plan_id        TEXT NOT NULL REFERENCES plans(id),
  kind              TEXT NOT NULL CHECK (kind IN ('upgrade', 'downgrade', 'cycle_change')),
  status            TEXT NOT NULL DEFAULT 'requested'
                    CHECK (status IN ('requested', 'awaiting_payment', 'scheduled', 'applied', 'rejected', 'cancelled')),
  effective_at      TEXT,
  proration_credit  INTEGER NOT NULL DEFAULT 0,
  amount_due        INTEGER NOT NULL DEFAULT 0,
  invoice_id        TEXT REFERENCES platform_invoices(id),
  note              TEXT,
  requested_by      TEXT,
  created_at        TEXT NOT NULL,
  applied_at        TEXT
);
CREATE INDEX IF NOT EXISTS idx_plan_changes_tenant ON plan_changes(tenant_id, created_at);

-- Trial-abuse prevention: one trial per phone number and per email domain.
CREATE TABLE IF NOT EXISTS trial_claims (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone        TEXT,
  email_domain TEXT,
  claimed_at   TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'registration'
);
CREATE INDEX IF NOT EXISTS idx_trial_claims_phone ON trial_claims(phone);
CREATE INDEX IF NOT EXISTS idx_trial_claims_domain ON trial_claims(email_domain);

INSERT OR IGNORE INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('control.billing.view',   'platform', 'billing', 'عرض الفواتير والمدفوعات', 'View invoices and payments'),
  ('control.billing.manage', 'platform', 'billing', 'تأكيد المدفوعات وتعديل الفواتير', 'Confirm payments and manage invoices');

INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES
  ('super_admin', 'control.billing.view'),
  ('super_admin', 'control.billing.manage'),
  ('platform_accountant', 'control.billing.view'),
  ('platform_accountant', 'control.billing.manage'),
  ('platform_support', 'control.billing.view');

INSERT OR IGNORE INTO notification_templates (key, locale, title, body) VALUES
  ('invoice.issued','ar','فاتورة جديدة','صدرت فاتورة بقيمة {{total}} ج.م على حساب {{company}}. رقم الفاتورة {{number}}.'),
  ('invoice.issued','en','New invoice','Invoice {{number}} for {{total}} EGP was issued on {{company}}.'),
  ('payment.received','ar','تم استلام الدفع','تم تأكيد دفعة بقيمة {{total}} ج.م. الاشتراك نشط.'),
  ('payment.received','en','Payment received','A payment of {{total}} EGP was confirmed. The subscription is active.'),
  ('payment.rejected','ar','الدفعة لم تُعتمد','دفعة بقيمة {{total}} ج.م لم تُعتمد. السبب: {{reason}}'),
  ('payment.rejected','en','Payment not confirmed','A payment of {{total}} EGP was not confirmed. Reason: {{reason}}'),
  ('trial.blocked','ar','التجربة المجانية غير متاحة','التجربة المجانية متاحة مرة واحدة لكل رقم موبايل ودومين بريد. الحساب مفتوح بدون تجربة.'),
  ('trial.blocked','en','Free trial not available','A free trial is available once per phone number and email domain. The account is open without a trial.'),
  ('plan_change.scheduled','ar','تم جدولة تغيير الباقة','تغيير الباقة هيتطبق في نهاية الفترة الحالية.'),
  ('plan_change.scheduled','en','Plan change scheduled','The plan change applies at the end of the current period.');

INSERT OR IGNORE INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('app.billing.view',    'tenant', 'billing', 'عرض الفواتير', 'View invoices'),
  ('app.billing.declare', 'tenant', 'billing', 'تسجيل دفعة', 'Declare a payment');

INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES
  ('owner', 'app.billing.view'), ('owner', 'app.billing.declare'),
  ('admin', 'app.billing.view'), ('admin', 'app.billing.declare');
