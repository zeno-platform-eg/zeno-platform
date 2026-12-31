# PROJECT_STATE

Last updated: 31 December 2026, by the build session that started the company
platform. Read this first; it is written so a fresh session can continue without
the conversation.

## Where the project stands

The platform (`ZENO`: Store, Seller, Ship, Control) is live and green. The company
layer — the showcase, the request door, the research schema — is new on branch
`feat/company-platform` and is **not pushed**; patches are in the handoff.

- Repository: `github.com/zeno-platform-eg/zeno-platform`
- Branch point: `d9ae8cb` (the brief said `ee02df9`; HEAD had moved one commit)
- Suite: **410/410** on this branch (397 before it), on PostgreSQL
- Live: https://zeno-platform-production.up.railway.app

## What was built in this session

1. `082_company_site.sql` — company tables: categories, sectors, services,
   products, problems, FAQs, leads.
2. `083_company_catalogue.sql` — the real taxonomy and content: 8 kinds of work,
   7 sectors, 6 services, 4 products (3 live, 1 planned), 5 recorded problems,
   9 questions.
3. `084_company_leads_permissions.sql` — `control.leads.view` / `.manage`.
4. `085_company_research.sql` — the research gate: product types (the ten he
   named), solution shapes, sources, competitors, opportunities, shape checks.
5. `086_company_research_seed.sql` — day one of the research database, from the
   31 December market pass.
6. `src/services/company.js`, `src/api/companyEndpoints.js`,
   `src/routes/company.js`, `src/views/company.js`, `src/public/company.css`.
7. Control: `/control/leads` inbox, lead detail, status change (audited).
8. 13 new tests covering the pages, the doors, the forms, the pipeline and the
   identity rules.

## Decisions taken (and why)

- **One app, not two.** The company platform is a module inside ZENO. A second
  service would recreate the seam the founder asked to remove. See
  `docs/company-platform/architecture.md`.
- **The row decides the door.** A product's call to action comes from its status
  and plan code, so an unbuilt product cannot get a subscribe button.
- **Platform tables only.** No company table carries a `tenant_id`; the bridge to
  a customer is `company_leads.user_id/tenant_id`, written at approval.
- **Honest empty states.** Four of the eight categories have nothing built under
  them yet. Their pages say so and offer the request door, rather than showing
  invented products.
- **Blog and case studies are not built.** They need his words and real clients.
- **The founder's name stays in the public footer.** His instruction says
  `/about` only, but the shipped platform puts his line in every public footer and
  the existing suite enforces it on every public page. Changing it would break
  tested behaviour, so it was left alone and flagged instead. **Needs his answer.**
- **The showcase home is `/categories` for now.** Swapping `/` from the merchant
  landing to the company showcase changes what a merchant lands on; that is his
  call, not a builder's.

## Open questions for the founder

1. His name in every footer, or only on `/about`? (The suite currently requires it
   everywhere.)
2. Does `/` become the company showcase, with the merchant landing moved to
   `/systems`?
3. The day-one research report file was not on the build machine. It is needed to
   add one source row per vendor with its URL.
4. Blog and case studies: when he supplies the words and the clients, the tables
   and pages follow the same pattern as the rest of the showcase.

## How to run it

```bash
npm install
export DATABASE_URL=postgresql://…/zeno
npm run migrate && npm run setup:founder && npm start
npm test   # needs ZENO_TEST_DATABASE_URL pointing at a database named *test*
```

## Next tasks

`docs/company-platform/tasks.md` — items B1–B4 next (content editing in Control,
and linking a lead to the account at approval), then C3–C6 (research screens,
reports, export).
