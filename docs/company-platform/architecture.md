# Phase 2 — how the company platform sits on the existing one

## The decision

**One application, one database, one identity.** The company platform is a new
module inside the existing ZENO app, not a second service.

Why: the thing that makes the two faces feel like one product is that they already
are one process. A separate service would mean a second session model, a second
deploy, a second copy of the design system, and a handoff between them — which is
exactly the seam the founder asked to avoid. Everything the showcase needs to
borrow (plans, prices, the registration flow, the account) lives in this process
already.

What is a new module inside the app:

| New | Lives in | Touches |
| --- | --- | --- |
| Company content tables | `company_*` tables, migrations 082–086 | Platform database only |
| Company service layer | `src/services/company.js` | Reads/writes only `company_*` |
| Company endpoints | `src/api/companyEndpoints.js`, registered in `endpoints.js` | Same auth/CSRF/rate-limit machinery |
| Showcase pages | `src/routes/company.js`, `src/views/company.js`, `src/public/company.css` | Public chrome, own paths |
| Requests inbox | three routes in `src/routes/control.js`, one nav entry | Control surface, `control.leads.*` permissions |

## Where the tenant boundary falls

The company layer is **platform data**, in the `PLATFORM` list of
`table-scope.js`. No company table carries a `tenant_id`, and none of them is read
on a merchant's own project. The only bridge to a customer is two columns on
`company_leads` — `user_id` and `tenant_id` — written when his account actually
exists, by the same phone/email match `client_registrations` already uses.

That keeps the isolation story intact: a merchant's trading data never enters the
company layer, and the company layer never reads a merchant's tables.

## How a product he sells relates to a customer in the CRM

`company_products` is the catalogue. A product that is `live` carries a
`plan_code`; the plan is the price, in `plans`, and the door is
`/register?system=<plan_code>` — the flow that already creates the tenant, the
subscription and the setup link. So:

```
company_products (catalogue, what it is, who it is for)
        │  plan_code (only when status = live)
        ▼
plans ──► registration_requests ──► tenants + subscriptions + users
        ▲                                   │
        │                                   ▼
company_leads (a person who asked) ──► user_id / tenant_id (linked at approval)
```

A product that is not live has no plan and no subscribe door; it has a request
door instead, which writes a `company_leads` row. The same row type serves a
service with no product, a consultation, and a plain message. One table, one
pipeline, one inbox.

## Reuse versus new, plainly

- **Reused, unchanged**: plans/subscriptions/billing, registration and client
  registration, tenancy, RBAC, audit, rate limits, the design system, the test
  harness.
- **Reused with an addition**: Control's nav and routes (one entry, three routes);
  `endpoints.js` (one require); `server.js` (one mount); `table-scope.js` (the new
  table names).
- **Not reused, on purpose**: nothing was copied from the four systems into the
  company layer. The showcase does not read a tenant's products or orders to look
  busy.

## The two faces, joined

1. One header on every showcase page, from `views/company.js::companyHead`. It
   reads the `zeno_app` session: signed out it offers «ابدأ الآن», signed in it
   offers «حسابي» and links into the workspace. Same tokens, same fonts, same
   lockup as the working side.
2. One rule for every call to action: **the row decides**. `productDoor()` returns
   either the subscribe door (live + plan) or the request door. A view cannot
   invent a buy button.
3. Every category page carries both doors, always: what is ready under it, and the
   request path for what is not. Where nothing is ready, the page says so in words
   instead of showing an empty grid.
4. After submitting, a reference page: the reference, what happens next, and one
   offer to attach the request to an account with the same number. The request
   exists before the account does, and `linkLeadToAccount()` joins them when the
   account appears.
5. The working side stays calm. The showcase gets the light; the registration
   form, the invoice and the inbox do not.

## What would make me change this

- If the company site ever needs its own release cadence or its own team, the
  module boundary above is already the seam to cut along.
- If the research database grows past a few thousand opportunities with heavy
  querying, the `company_*` tables are the ones to move first — they have no
  foreign key into a tenant's data.
