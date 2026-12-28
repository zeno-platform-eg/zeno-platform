# API v1

The API is the only data surface. The browser pages are view controllers that call
these endpoints over loopback with the visitor's own session, so no screen can
bypass authentication, permissions or tenant scoping.

Live reference: `/api/v1/docs` (human) and `/api/v1/openapi.json` (OpenAPI 3.1,
generated from `src/api/endpoints.js` — not written by hand).

## Conventions

- Auth: httpOnly session cookie, `zeno_ctl` (platform) or `zeno_app` (tenant).
- Mutations require `X-CSRF-Token`, returned by `GET /api/v1/auth/me`.
- Mutations marked idempotent accept `Idempotency-Key`; a replay returns the
  recorded response with `Idempotent-Replay: true`, and the same key with a
  different payload returns `409 idempotency_conflict`.
- Errors: `{ "error": { "status", "code", "message", "message_ar", "fields?" } }`.
- Tenant routes take the tenant from the session; a `tenant_id` in the body is
  ignored.

## Endpoints

| Method | Path | Auth | Permission |
| --- | --- | --- | --- |
| GET | `/health` | public | — |
| GET | `/public/brand` | public | — |
| GET | `/plans` | public | — |
| GET | `/plans/catalog` | platform | `control.plans.view` |
| GET | `/plans/:code` | platform | `control.plans.view` |
| POST | `/plans/:id` | platform + CSRF | `control.plans.manage` |
| POST | `/plans/:code/features` | platform + CSRF | `control.plans.manage` |
| POST | `/auth/login` | public | — |
| POST | `/auth/logout` | tenant + CSRF | — |
| GET | `/auth/me` | tenant | — |
| GET | `/auth/setup-token` | public | — |
| POST | `/auth/setup-password` | public | — |
| POST | `/registrations` | public | — |
| GET | `/registrations` | platform | `control.registrations.view` |
| GET | `/registrations/:id` | platform | `control.registrations.view` |
| POST | `/registrations/:id/approve` | platform + CSRF | `control.registrations.review` |
| POST | `/registrations/:id/reject` | platform + CSRF | `control.registrations.review` |
| POST | `/registrations/:id/request-info` | platform + CSRF | `control.registrations.review` |
| GET | `/tenants` | platform | `control.tenants.view` |
| POST | `/tenants` | platform + CSRF | `control.tenants.manage` |
| GET | `/tenants/:id` | platform | `control.tenants.view` |
| POST | `/tenants/:id/status` | platform + CSRF | `control.tenants.manage` |
| POST | `/tenants/:id/extend-trial` | platform + CSRF | `control.tenants.manage` |
| POST | `/tenants/:id/setup-link` | platform + CSRF | `control.tenants.manage` |
| POST | `/tenants/:id/reset-owner-password` | platform + CSRF | `control.tenants.manage` |
| GET | `/billing/invoices` | platform | `control.billing.view` |
| GET | `/billing/invoices/:id` | platform | `control.billing.view` |
| POST | `/billing/invoices` | platform + CSRF | `control.billing.manage` |
| POST | `/billing/invoices/:id/void` | platform + CSRF | `control.billing.manage` |
| GET | `/billing/payments` | platform | `control.billing.view` |
| POST | `/billing/payments` | platform + CSRF | `control.billing.manage` |
| POST | `/billing/payments/:id/confirm` | platform + CSRF | `control.billing.manage` |
| POST | `/billing/payments/:id/reject` | platform + CSRF | `control.billing.manage` |
| POST | `/billing/plan-changes` | platform + CSRF | `control.billing.manage` |
| POST | `/billing/plan-changes/:id/apply` | platform + CSRF | `control.billing.manage` |
| GET | `/tenant/billing` | tenant | `app.billing.view` |
| POST | `/tenant/billing/payments` | tenant + CSRF | `app.billing.declare` |
| POST | `/tenant/plan-changes` | tenant + CSRF | `app.subscription.request` |
| GET | `/control/dashboard` | platform | `control.dashboard.view` |
| GET | `/settings` | platform | `control.settings.manage` |
| POST | `/settings` | platform + CSRF | `control.settings.manage` |
| GET | `/audit` | platform | `control.audit.view` |
| GET | `/filters` | tenant | — |
| POST | `/filters` | tenant + CSRF | — |
| DELETE | `/filters/:id` | tenant + CSRF | — |
| GET | `/profile` | platform | `control.dashboard.view` |
| POST | `/profile` | platform + CSRF | `control.dashboard.view` |
| POST | `/profile/password` | platform + CSRF | `control.dashboard.view` |
| GET | `/tenant` | tenant | — |
| PUT | `/tenant/branding` | tenant + CSRF | `app.company.manage` |
| GET | `/tenant/users` | tenant | `app.users.manage` |
| POST | `/tenant/users` | tenant + CSRF | `app.users.manage` |
| POST | `/tenant/users/:id/status` | tenant + CSRF | `app.users.manage` |
| GET | `/tenant/subscription` | tenant | `app.subscription.view` |
| POST | `/tenant/subscription/request` | tenant + CSRF | `app.subscription.request` |
| GET | `/tenant/notifications` | tenant | — |
| GET | `/tenant/store` | tenant | `app.store.view` |
| PUT | `/tenant/store/settings` | tenant + CSRF | `app.store.settings` |
| GET | `/tenant/store/products` | tenant | `app.store.view` |
| GET | `/tenant/store/products/:id` | tenant | `app.store.view` |
| POST | `/tenant/store/products` | tenant + CSRF | `app.store.products` |
| POST | `/tenant/store/products/:id` | tenant + CSRF | `app.store.products` |
| DELETE | `/tenant/store/products/:id` | tenant + CSRF | `app.store.products` |
| POST | `/tenant/store/categories` | tenant + CSRF | `app.store.products` |
| DELETE | `/tenant/store/categories/:id` | tenant + CSRF | `app.store.products` |
| GET | `/tenant/store/orders` | tenant | `app.store.orders` |
| GET | `/tenant/store/orders/:id` | tenant | `app.store.orders` |
| POST | `/tenant/store/orders/:id/status` | tenant + CSRF | `app.store.orders` |
| GET | `/tenant/store/coupons` | tenant | `app.store.view` |
| POST | `/tenant/store/coupons` | tenant + CSRF | `app.store.settings` |
| POST | `/tenant/store/coupons/:id/toggle` | tenant + CSRF | `app.store.settings` |
| GET | `/tenant/store/customers` | tenant | `app.store.view` |
| GET | `/storefront/:slug` | public | — |
| GET | `/storefront/:slug/products/:id` | public | — |
| GET | `/storefront/:slug/cart` | public | — |
| POST | `/storefront/:slug/cart` | public | — |
| POST | `/storefront/:slug/cart/remove` | public | — |
| POST | `/storefront/:slug/checkout` | public | — |
| POST | `/storefront/:slug/reviews` | public | — |

Money and shipping operations of later phases will be added to the same table with
`idempotent: true`; the idempotency store is already in place.
