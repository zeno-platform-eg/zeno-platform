-- The research database: the gate a product has to pass before it is built.
--
-- The founder's rule is that nothing is developed before the study, the demand
-- check, the feasibility and his approval. That makes this schema the gate, not
-- a notebook: an opportunity is a row with a product type, a sector, an
-- audience, a problem, evidence, feasibility, and — the part that decides
-- whether it is ready — a recorded comparison of the shapes it could take.
--
-- Nothing here duplicates the public problem record. company_problems is what a
-- visitor reads; company_opportunities is the working row behind it, and the
-- comparison of shapes is what turns one into the other.

-- The ten kinds of digital product ZENO searches for. Not a menu in a document:
-- a row per kind, so a report per kind is a query and cannot drift from the data.
CREATE TABLE IF NOT EXISTS company_product_types (
  id          text PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  scope_ar    text NOT NULL DEFAULT '',
  scope_en    text NOT NULL DEFAULT '',
  sort_order  integer NOT NULL DEFAULT 100,
  status      text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  created_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

-- The shapes a solution can take. A comparison is only meaningful against a
-- fixed list, so the list is a table too.
CREATE TABLE IF NOT EXISTS company_solution_shapes (
  id          text PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  is_software integer NOT NULL DEFAULT 1,
  sort_order  integer NOT NULL DEFAULT 100,
  created_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS company_sources (
  id            text PRIMARY KEY,
  url           text NOT NULL DEFAULT '',
  title         text NOT NULL,
  publisher     text NOT NULL DEFAULT '',
  published_at  text,
  retrieved_at  text NOT NULL,
  note_ar       text NOT NULL DEFAULT '',
  note_en       text NOT NULL DEFAULT '',
  created_at    text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS company_competitors (
  id            text PRIMARY KEY,
  sector_id     text REFERENCES company_sectors(id),
  name          text NOT NULL,
  what_ar       text NOT NULL DEFAULT '',
  what_en       text NOT NULL DEFAULT '',
  price_note    text NOT NULL DEFAULT '',
  source_id     text REFERENCES company_sources(id),
  verified_at   text,
  confidence    text NOT NULL DEFAULT 'hypothesis' CHECK (confidence IN ('hypothesis', 'evidence', 'verified')),
  created_at    text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

-- One row per opportunity. `ready_for_development` is derived from the founder's
-- gate, not from enthusiasm: it needs a study, an evidence level, a shape
-- decision, and his approval recorded.
CREATE TABLE IF NOT EXISTS company_opportunities (
  id               text PRIMARY KEY,
  slug             text NOT NULL UNIQUE,
  product_type_id  text REFERENCES company_product_types(id),
  sector_id        text REFERENCES company_sectors(id),
  problem_id       text REFERENCES company_problems(id),
  title_ar         text NOT NULL,
  title_en         text NOT NULL,
  audience_ar      text NOT NULL DEFAULT '',
  audience_en      text NOT NULL DEFAULT '',
  problem_ar       text NOT NULL DEFAULT '',
  problem_en       text NOT NULL DEFAULT '',
  evidence_ar      text NOT NULL DEFAULT '',
  evidence_en      text NOT NULL DEFAULT '',
  confidence       text NOT NULL DEFAULT 'hypothesis' CHECK (confidence IN ('hypothesis', 'evidence', 'verified')),
  demand_check     text NOT NULL DEFAULT 'not_done' CHECK (demand_check IN ('not_done', 'planned', 'done')),
  feasibility      text NOT NULL DEFAULT 'not_assessed' CHECK (feasibility IN ('not_assessed', 'easy', 'medium', 'hard')),
  chosen_shape_id  text REFERENCES company_solution_shapes(id),
  shape_reason_ar  text NOT NULL DEFAULT '',
  shape_reason_en  text NOT NULL DEFAULT '',
  revenue_note     text NOT NULL DEFAULT '',
  priority         integer NOT NULL DEFAULT 100,
  stage            text NOT NULL DEFAULT 'researching' CHECK (stage IN ('idea', 'researching', 'validated', 'evaluating', 'approved', 'in_development', 'launched', 'archived')),
  founder_approved_at text,
  created_at       text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at       text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

-- The comparison itself: every shape considered for one opportunity, with what
-- it would cost, how hard it is, and why it lost. A problem without at least two
-- rows here has not been through the comparison and is not ready.
CREATE TABLE IF NOT EXISTS company_shape_checks (
  id             text PRIMARY KEY,
  opportunity_id text NOT NULL REFERENCES company_opportunities(id),
  shape_id       text NOT NULL REFERENCES company_solution_shapes(id),
  cost_note      text NOT NULL DEFAULT '',
  effort         text NOT NULL DEFAULT 'medium' CHECK (effort IN ('low', 'medium', 'high')),
  verdict        text NOT NULL DEFAULT 'considered' CHECK (verdict IN ('chosen', 'considered', 'rejected')),
  reason_ar      text NOT NULL DEFAULT '',
  reason_en      text NOT NULL DEFAULT '',
  created_at     text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  UNIQUE (opportunity_id, shape_id)
);

CREATE INDEX IF NOT EXISTS idx_opportunities_type ON company_opportunities (product_type_id, stage);
CREATE INDEX IF NOT EXISTS idx_shape_checks_opp ON company_shape_checks (opportunity_id);

INSERT INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('control.research.view', 'platform', 'research', 'عرض قاعدة الأبحاث', 'View the research database'),
  ('control.research.manage', 'platform', 'research', 'إدارة الأبحاث والفرص', 'Manage research and opportunities')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('super_admin', 'control.research.view'),
  ('super_admin', 'control.research.manage')
ON CONFLICT DO NOTHING;
