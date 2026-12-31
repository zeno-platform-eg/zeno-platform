# Phase 3 — the executable task list

Each item is sized so one builder can take it, finish it, and prove it. "Proof" is
what the test suite must show; nothing is done because a page exists.

## A. The showcase (Phase 4) — done on this branch unless marked

| # | Task | Produces | Proven done by |
| --- | --- | --- | --- |
| A1 | Company schema: categories, sectors, services, products, problems, FAQs, leads | migrations 082–084 | `npm run migrate` on an empty database; 410/410 suite |
| A2 | Seed the taxonomy and content | migration 083: 8 categories, 7 sectors, 6 services, 4 products, 5 problems, 9 questions | the suite asserts every row renders on its page |
| A3 | Showcase pages with real data | `/categories`, `/categories/:slug`, `/products`, `/products/:slug`, `/solutions`, `/solutions/:slug`, `/sectors`, `/sectors/:slug`, `/discovery`, `/discovery/:slug`, `/faq` | every page 200 + its rows present + no dead internal link |
| A4 | The request door | `/quote`, `/consultation`, `/contact`, `POST`, `/thanks` | a real post writes one row; a bad post writes none; 429 after four from one phone |
| A5 | The Founder's inbox | `/control/leads`, `/control/leads/:id`, status change | the reference appears in the inbox; the change is audited |
| A6 | The product door rule | `productDoor()` | live product links `/register?system=`; unbuilt product links `/quote?product=` and never `/register` |
| A9 | **Next run, first job**: the visual pass, seen in a browser | the ten references' language on the showcase home, product and category pages: lit hero panel, real gauges fed by the database, device framing | a screenshot of each surface, reviewed before it is called done; the numbers on it match the tables |
| A7 | **Not done, deliberately**: the company home at `/` | — | the showcase home is `/categories` today; swapping `/` changes what a merchant lands on, so it waits for his word |
| A8 | **Not done, blocked on him**: blog and case studies | — | needs his words and real clients; no invented articles or results |

## B. Accounts, permissions, isolation (Phase 5)

| # | Task | Produces | Proven done by |
| --- | --- | --- | --- |
| B1 | Company-role permissions | `control.research.*` exists; add `control.company.*` for content editing | a support account is refused the content endpoints |
| B2 | Content editing in Control | edit category/sector/service/product/FAQ rows | a change saved in Control appears on the public page, tested |
| B3 | Link the lead to the account at approval | call `linkLeadToAccount()` from the approval path | a lead with the same phone shows `tenant_id` after approval |
| B4 | Tenant-isolation regression test for the company layer | — | a tenant session cannot read any `company_*` admin endpoint |

## C. Discovery centre and research (Phase 6)

| # | Task | Produces | Proven done by |
| --- | --- | --- | --- |
| C1 | Research schema | migrations 085–086: product types, shapes, sources, competitors, opportunities, shape checks | migrate on empty DB; the seeded opportunity has 6 shape rows |
| C2 | The gate | `ready_for_development` computed, never typed | an opportunity without a shape decision and a founder approval cannot reach `approved` |
| C3 | Control research screens | list + detail for opportunities, competitors, sources | create → read → edit round trip over HTTP |
| C4 | ~~Re-supply the day-one report file~~ **done** | 27 source rows with URLs (migration 087) | every competitor carries a `source_id`, and the four gaps are rows in `company_research_gaps` |
| C5 | The eleven reports | one view per product type plus the database view, all over the same rows | each report's totals equal the table totals for that type |
| C6 | Export | CSV and XLSX from the same rows (the repo already ships `exceljs`) | a downloaded file parses back to the same row count |

## D. Product catalogue and CRM (Phases 7–8)

| # | Task | Produces | Proven done by |
| --- | --- | --- | --- |
| D1 | Product pages managed from Control | create/edit a product with its plan code and door | a new product appears on `/products` and its door is correct |
| D2 | CRM pipeline on `company_leads` | stages, notes, owner, next action | a lead moved through every stage leaves an audit row each time |
| D3 | Projects | `company_projects` + stages + tasks, linked to a lead and a tenant | a project created from a won lead shows on the client's page |
| D4 | Quote documents | a PDF quote from a project row (`pdfkit` is already a dependency) | the PDF total equals the row total |

## E. Client portal, subscriptions, billing (Phase 9)

| # | Task | Produces | Proven done by |
| --- | --- | --- | --- |
| E1 | Client portal over the existing tenant account | subscriptions, invoices, requests, projects, tickets on one page | a tenant sees only his own rows; cross-tenant read refused |
| E2 | Renewal, upgrade, cancel | over `subscriptions`/`plan_changes` | a plan change keeps the recorded price of the current period |

## F. Support, analytics, AI (Phase 10)

| # | Task | Produces | Proven done by |
| --- | --- | --- | --- |
| F1 | Client support desk | tickets scoped to the company layer, not the tenant's own desk | a ticket opened by a client is visible to the Founder only |
| F2 | Analytics | funnel from visit → request → account → subscription | the funnel numbers reconcile with the tables |
| F3 | AI assistant, reviewable only | draft classifications and summaries, never auto-executed | every output lands in a queue a person must accept |

## G. Hardening and launch (Phases 11–12)

| # | Task | Produces | Proven done by |
| --- | --- | --- | --- |
| G1 | Security pass | CSRF, rate limits, honeypots, permission denials audited on every new write | a denial writes an audit row; a cross-tenant read is refused |
| G2 | Performance pass | page weight and query count on the showcase over a slow connection | the number is recorded, not asserted |
| G3 | Backup and restore drill | a restore that actually runs | a restored copy answers `/health` with the same migration count |
| G4 | Operations doc | how to run, back up, restore, and roll back | a second person can follow it without asking |
