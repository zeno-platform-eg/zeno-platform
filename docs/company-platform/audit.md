# Phase 1 — what exists, what is reusable, what is new

Baseline: `github.com/zeno-platform-eg/zeno-platform`, HEAD **d9ae8cb** (one commit
after the `ee02df9` named in the brief), suite **397/397 green** on a real
PostgreSQL 19 in this environment, 29 seconds.

## What the platform is

One Node 22 + Express application, server-rendered, PostgreSQL only (the README's
"SQLite, PostgreSQL not implemented" line is stale and is corrected on this
branch). 148 source files, ~54k lines, 81 migrations, ~60 tables, four systems:
Store, Seller, Ship, and Control.

- **Every screen talks to `/api/v1`** over a loopback call carrying the visitor's
  own cookie (`src/core/internalApi.js`). Page controllers hold no SQL, so the
  auth, CSRF, permission and tenant checks that guard the API are exactly the
  checks that guard the pages.
- **Permissions are rows** (`permissions`, `role_permissions`,
  `member_permissions`), loaded once per request; denials are audited.
- **Two session surfaces** with separate cookies: `zeno_ctl` (platform staff) and
  `zeno_app` (tenant members). A tenant cookie cannot be replayed on Control.
- **Tenant isolation in three layers**: tenant id from the session only, an
  endpoint guard that re-reads membership each request, and
  `rbac.assertTenantScope` in the services. The suite proves it with real
  cross-tenant HTTP calls.
- **Data split**: platform tables (who registered, what they pay) versus tenant
  tables (their trading), with a router that sends each statement to the right
  database and refuses rather than guesses (`src/db/router.js`, `table-scope.js`).

## What is reusable as it stands

| Area | Where | Why it is reused rather than rebuilt |
| --- | --- | --- |
| Plans, subscriptions, trials, invoices, payments, ledger | `services/plans.js`, `subscriptions.js`, `billing.js`, `controlMoney.js` | Already priced, tested, and the price list the company site must not duplicate |
| The request door | `registration_requests`, `client_registrations`, `/register`, `/client/register`, `services/registration.js` | Takes a person from "I want a system" to a tenant with a setup link |
| Tenancy | `tenants`, `tenant_members`, `tenant_branding`, `tenant_modules` | The account a subscriber ends up in |
| Identity and design | `views/layout.js` (`publicPage`, `shell`, `lockup`, `field`), `design/tokens.js`, `base.css` | Dark identity, RTL-first, two switchable identities, no inline styles |
| i18n | `core/i18n.js` (`bi(locale, ar, en)`) | Arabic first, English on `?lang=en`, already everywhere |
| Test harness | `tests/run.js` | Boots the real app on an ephemeral port and drives it over HTTP |

## What is genuinely new

The company layer had no tables and no pages. Everything below is new work, not a
rebuild:

1. The taxonomy the founder sells by: ten kinds of digital product, seven sectors,
   six delivery services, and a product catalogue that is **not** the plan list.
2. The problem record with **stage** and **confidence** as separate columns, and
   the research tables behind it (sources, competitors, opportunities, shape
   comparisons).
3. The request door: quotes, consultations and messages in one table, reachable
   from every category and every product.
4. The CRM pipeline over those requests, and its Control inbox.
5. Still to come: projects, the client support desk, market-intelligence reports,
   the AI assistant, and the super-admin surfaces for all of it.

## Deliberately not done

- **Blog and client case studies.** A blog needs his words; case studies need real
  clients and real numbers. Both pages are unbuilt and unlinked rather than filled
  with invented articles and invented results.
- **Anything touching the ship desk, the courier portal or a tenant's data.** Off
  limits for this run by instruction.
