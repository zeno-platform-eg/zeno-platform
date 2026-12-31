-- The company platform: the public site's own tables.
--
-- ZENO already has a platform (tenants, subscriptions, plans, invoices) and four
-- systems. What the company site needs is different data: what ZENO sells as a
-- company (sectors, services, products), what it has found in the market
-- (problems, with the evidence behind each one), and the people who ask for a
-- quote or a consultation. None of it belongs to a tenant, so all of it lives on
-- the platform database and none of these tables carries a tenant_id.
--
-- Nothing here is a copy of an existing table. `plans` stays the price list; a
-- company_product that is live points at its plan by code instead of repeating
-- the price.

CREATE TABLE IF NOT EXISTS company_sectors (
  id          text PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  summary_ar  text NOT NULL,
  summary_en  text NOT NULL,
  pain_points text NOT NULL DEFAULT '[]',
  sort_order  integer NOT NULL DEFAULT 100,
  status      text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  created_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

-- The kinds of work ZENO sells, in the founder's own list: applications,
-- platforms, digital solutions, SaaS systems, ERP systems, CRM systems, websites
-- and web platforms, and AI tools. This is the taxonomy the showcase is built
-- on, so it is a table rather than a menu written into a view: a category page
-- lists what exists under it and carries the request door for what does not.
CREATE TABLE IF NOT EXISTS company_categories (
  id          text PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  summary_ar  text NOT NULL,
  summary_en  text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 100,
  status      text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  created_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS company_services (
  id          text PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  category_id text REFERENCES company_categories(id),
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  summary_ar  text NOT NULL,
  summary_en  text NOT NULL,
  body_ar     text NOT NULL DEFAULT '',
  body_en     text NOT NULL DEFAULT '',
  deliverables text NOT NULL DEFAULT '[]',
  sort_order  integer NOT NULL DEFAULT 100,
  status      text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  created_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

-- A product ZENO sells. `status` is the truth about it: a product that is not
-- built is not sold, and the page says so instead of showing a buy button.
CREATE TABLE IF NOT EXISTS company_products (
  id          text PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  category_id text REFERENCES company_categories(id),
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  tagline_ar  text NOT NULL DEFAULT '',
  tagline_en  text NOT NULL DEFAULT '',
  problem_ar  text NOT NULL DEFAULT '',
  problem_en  text NOT NULL DEFAULT '',
  summary_ar  text NOT NULL DEFAULT '',
  summary_en  text NOT NULL DEFAULT '',
  features    text NOT NULL DEFAULT '[]',
  status      text NOT NULL DEFAULT 'planned' CHECK (status IN ('live', 'in_development', 'planned', 'retired')),
  plan_code   text,
  href        text,
  sort_order  integer NOT NULL DEFAULT 100,
  created_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

-- A problem found in the market, at the stage it has actually reached. The
-- stage and the confidence are two separate columns on purpose: a problem can be
-- well described and still be a hypothesis, and the site says which it is.
CREATE TABLE IF NOT EXISTS company_problems (
  id              text PRIMARY KEY,
  slug            text NOT NULL UNIQUE,
  sector_id       text REFERENCES company_sectors(id),
  title_ar        text NOT NULL,
  title_en        text NOT NULL,
  description_ar  text NOT NULL,
  description_en  text NOT NULL,
  stage           text NOT NULL DEFAULT 'idea' CHECK (stage IN ('idea', 'researching', 'validated', 'evaluating', 'approved', 'in_development', 'launched', 'archived')),
  confidence      text NOT NULL DEFAULT 'hypothesis' CHECK (confidence IN ('hypothesis', 'evidence', 'verified')),
  evidence_ar     text NOT NULL DEFAULT '',
  evidence_en     text NOT NULL DEFAULT '',
  solution_ar     text NOT NULL DEFAULT '',
  solution_en     text NOT NULL DEFAULT '',
  last_verified_at text,
  priority        integer NOT NULL DEFAULT 100,
  created_at      text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at      text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS company_faqs (
  id          text PRIMARY KEY,
  category    text NOT NULL DEFAULT 'general',
  question_ar text NOT NULL,
  question_en text NOT NULL,
  answer_ar   text NOT NULL,
  answer_en   text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 100,
  status      text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  created_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

-- One row per person who asked for something: a quote, a consultation, or a
-- message. The row is the platform's intake record and the CRM reads it.
CREATE TABLE IF NOT EXISTS company_leads (
  id            text PRIMARY KEY,
  reference     text NOT NULL UNIQUE,
  kind          text NOT NULL CHECK (kind IN ('quote', 'consultation', 'contact')),
  name          text NOT NULL,
  phone         text NOT NULL,
  email         text NOT NULL DEFAULT '',
  company_name  text NOT NULL DEFAULT '',
  sector_id     text REFERENCES company_sectors(id),
  service_id    text REFERENCES company_services(id),
  product_id    text REFERENCES company_products(id),
  budget        text NOT NULL DEFAULT '',
  timeline      text NOT NULL DEFAULT '',
  message       text NOT NULL DEFAULT '',
  source_path   text NOT NULL DEFAULT '',
  locale        text NOT NULL DEFAULT 'ar',
  -- The join to the account side: written when the person registers or is
  -- approved, by the same match client_registrations uses (email or phone).
  user_id       text,
  tenant_id     text,
  status        text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'qualified', 'proposal', 'won', 'lost')),
  ip_hash       text NOT NULL DEFAULT '',
  created_at    text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at    text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX IF NOT EXISTS idx_company_leads_status ON company_leads (status, created_at);
CREATE INDEX IF NOT EXISTS idx_company_leads_phone ON company_leads (phone);
CREATE INDEX IF NOT EXISTS idx_company_problems_sector ON company_problems (sector_id, stage);
