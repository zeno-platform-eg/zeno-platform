# MASTER_ROADMAP

The company platform, in the founder's twelve phases. Detail and proofs per item
live in `docs/company-platform/tasks.md`; this file is the order and the state.

| Phase | What it is | State |
| --- | --- | --- |
| 1 | Audit the existing platform | **done** — `docs/company-platform/audit.md` |
| 2 | PRD and architecture | **done** — `docs/company-platform/architecture.md` |
| 3 | Site map, UX, database design | **done for the showcase**; the rest follows the tasks file |
| 4 | The public site and identity | **done**: 11 showcase pages, 3 request pages, the reference page, Control inbox; 13 tests. Not done: the company home at `/`, blog, case studies |
| 5 | Accounts, permissions, isolation | **partly**: permissions for leads exist; content editing and the approval-time link are next (B1–B4) |
| 6 | Discovery centre and research | **schema and day-one data done** (085–087: 27 sources, 11 competitors, 6 opportunities, 14 shape comparisons, 4 open gaps), public record done; Control screens, the eleven reports and export are next (C3–C6) |
| 7 | Product catalogue | **public side done**; Control-side product management next (D1) |
| 8 | CRM, requests, projects | **requests done**; pipeline, projects, quote PDFs next (D2–D4) |
| 9 | Client portal, subscriptions, billing | reuses the shipped subscription engine; the portal page is next (E1–E2) |
| 10 | Support, analytics, AI | not started (F1–F3) |
| 11 | Security, functional, performance testing | the security half is tested continuously; performance and the restore drill are next (G1–G3) |
| 12 | Pilot and gradual launch | not started |

## The rule that gates everything

No product is developed before the study, the demand check, the feasibility and
the founder's approval. `company_opportunities` carries exactly those four facts,
and `company_shape_checks` carries the comparison that a problem must pass before
it can become a product. Building is downstream of the research table, not beside
it.
