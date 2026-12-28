# ZENO — Inspection report and execution plan

Prepared for the Founder's new enterprise-website specification (20 sections).
Nothing in this report is a promise: a line marked **Works** is backed by a test
or a measured page, and everything else is marked as it really is.

Date: 28 December 2026. Codebase inspected: `/workspace/zeno`.

---

## 0. What the project is today, in numbers

| Fact | Value |
| --- | --- |
| Runtime | Node.js 22, Express 4, one runtime dependency |
| Database | SQLite file, 63 tables, 24 migrations |
| Product API | `/api/v1`, 57 platform endpoints plus POS and store endpoints |
| Automated tests | **212 of 212 pass** (`npm test`) |
| Responsive gate | **36 of 36 pass**: 12 screens × 390 / 768 / 1440 |
| Public pages | 4: `/`, `/pricing`, `/register`, `/register/success` (+ `/set-password`) |
| Merchant pages | 6 in the workspace shell, plus 10 store-admin, 4 POS, 4 Ship, 4 Ship admin |
| Control pages | 12 |
| Storefront | 4 customer pages per tenant |

The four systems exist as separate systems with separate sign-in, shells, URL
spaces and permission checks: Store (customer shop), Seller (merchant
workspace), Ship (`/ship`), Control (`/control`). Tenant isolation, branding,
pricing from the database, trials, subscriptions, invoices, shipping, carriers,
settlements and returns are built and tested.

What this means for the new specification: **the engine is real and tested, and
the website around it is thin.** Almost everything he asks for in sections 3 to
6, 10 and 15 to 17 is website surface that does not exist yet, while sections 7
to 9 and 11 to 13 are largely built.

---

## 1. Section-by-section against his specification

### §1 Project identity — Works

Lockup, mark, navy/electric/cyan/white palette, Arabic-first typography, and the
founder line are in place. English is available on every page with `?lang=en`.
Nothing here needs rebuilding; the new spec's own constraint is to keep it.

### §2 Rules before execution — Done

The inspection below is that work. No parallel auth or subscription system
exists: one `users`, one `sessions`, one `subscriptions`, one `plans` table.

### §3 Home page — Thin

**A. Navigation.** Exists, but thin. Today: brand + four items
(السيستمات، تسجيل، ابدأ الآن، دخول). The spec asks for ten, including
الرئيسية، المميزات، الأسعار، تجربة الأنظمة، من نحن، تواصل معنا, and a language
selector. The bar is fixed on scroll today; the phone menu exists. **The language
selector is missing from the public bar** (the `?lang=` mechanism works, the
control does not exist on these pages).

**B. Hero.** Exists, but with the old copy. His new headline
«كل أعمالك.. تحت سيطرتك», the English title, the description and the three
buttons are not in it. There is no product visual.

**C. Systems section.** Exists as three cards (Store, Seller, Ship) plus a
packages row. **ZENO Control is not shown publicly**, and each system has no
independent icon, no features list, no audience line, no real screenshots and no
three buttons (اكتشف / جرب / اشترك).

**D. Shared features section.** Does not exist.

**E. Interactive product experience.** Does not exist. There is a real demo
tenant (متجر النور, `/s/nour-store`) but no guided, resettable, clearly-labelled
sandbox for the four systems.

### §4 Detailed system pages — Does not exist

There is no `/store`, `/seller`, `/ship`, `/control` marketing page. The only
system description anywhere is one sentence per card on the home page.

### §5 Pricing and subscriptions — Thin

Exists: `/pricing` and the plan editor in Control; prices come from the `plans`
table, so Super Admin can change them without code. Annual price exists per plan.

Missing: the enterprise quote-request form (with the ten fields he lists), its
storage, its success state, its admin notification and its follow-up screen in
Control. Annual saving is not computed from approved prices; the annual figure
is simply ten times the monthly one, which is a two-month discount nobody has
approved.

**Price conflict to settle before I touch anything.** The database today holds
Store 399 / 699, Seller 499 / 899, Ship 699 / 1199, Business **849**, Business
Pro 1490, Enterprise 2490. His new list says Business **950**. Eight of the nine
match; Business does not. I will not change a price until he says which is
right.

### §6 System advisor — Does not exist

No ZENO SYSTEM ADVISOR, no questions, no recommendation, no reasoning, no
priced recommendation.

### §7 Registration and subscription journey — Half built

Works and is tested: registration (one step, 12 fields, server-side Arabic
errors), reference number, approval, activation link, set-password, sign-in,
session, tenant creation, subscription record, invoices, plan change
(upgrade/downgrade) and renewal.

Missing: **self-service password reset** (only the Founder can reset a password
today), email/phone verification beyond the activation link, and a payment step,
because **no payment gateway is connected**. Cash on delivery is real on the
storefront; nothing else is, so nothing else may be shown.

### §8 Free trial — Works

Trials are created only by the Founder or by the policy switch in Control, with
a real end date; `scripts/reconcile.js` expires them; expiry suspends access and
never deletes data; `trial_claims` stops the same business claiming a second
trial. Extend and stop exist in Control.

### §9 Customer account portal — Mostly works

`/app` (dashboard), `/company`, `/users`, `/subscription` (plan, renewal date,
upgrade, downgrade), `/billing` (invoices), `/notifications`. Tenant isolation is
tested.

Missing: support requests, cancellation requests as a first-class record, and a
profile page.

### §10 Help centre and support — Does not exist

No knowledge base, no FAQ, no articles, no tickets, no ticket status, no reply
notifications, no assistant. There is no table for any of it.

### §11 Super Admin — Works, with gaps

Works: tenants (create, view, reset owner password), registrations (review,
approve, reject), plans and prices, billing, audit log, platform settings,
founder profile, shipping centre with CSV export.

Missing, all of it named in his §11: site content management, FAQ management,
article management, platform-level coupons, quote requests, contact messages,
notification-template editing, performance reports, and an identity/language
settings screen.

### §12 Per-tenant identity — Works

Company name, logo, colours, contact details, address and a custom-domain field
(the serving switch is deliberately off until DNS and SSL exist). ZENO's own
identity does not bleed into a tenant's workspace. The founder line and the
support number appear on registration and the owner portal, not inside tenant
panels.

### §13 Security and privacy — Works, with one honest gap

Server-side permission checks on every sensitive route, CSRF on every form,
sessions with signed cookies, rate limiting on sign-in and API abuse, audit log
for sensitive actions, hashed passwords, tenant isolation enforced in queries and
covered by tests, and a `support_access_grants` table for consented, time-boxed
support access.

Gap: there has been no independent penetration test, and I will not claim one.

### §14 UX and design — Works on what exists

Mobile-first, RTL and LTR, Arabic and English, reduced-motion support, loading,
empty and error states on the pages that exist, and the responsive gate at 36 of
36. The new visual register he just sent is **not** applied yet: that is Phase 2
of the plan below.

### §15 SEO — Barely exists

One meta description per page. No Open Graph, no structured data, no sitemap, no
`robots.txt`, no canonical or hreflang links, no per-system landing pages to rank
(they do not exist yet).

### §16 Analytics — Does not exist

No event capture, no funnel, no consent handling. Nothing is measured today.

### §17 Performance and quality — Partly measured

No client framework, gzipped assets, one stylesheet and one script per surface,
strict CSP, no dead buttons on built screens, no empty pages on built screens.
Core Web Vitals have not been measured, and there are no browser-level tests for
pages that do not exist yet.

### §18 Tests — Real, and honest about coverage

212 service and API tests, plus a 12-screen responsive gate. Both green. They do
not cover marketing pages, the advisor, quotes, tickets or analytics, because
those do not exist.

### §19 Delivery constraints — Respected

Nothing has been demolished, no system removed, no data lost, identity intact,
no invented prices, no fake success states, and no button shipped without a real
action.

### §20 Phased delivery — The plan below follows his seven phases exactly.

---

## 2. The visual register he sent

His reference image, read as register and not as content:

- one thin glassy container holding the whole hero, with a soft edge highlight;
- a pill-shaped navigation inside that container;
- near-black field with blurred blue and cyan blooms behind it;
- very little type, very large, centred in the upper third, with one italic
  accent word;
- one filled primary button beside one quiet secondary;
- a short row of small trust badges under the buttons;
- a glossy abstract ribbon filling the lower half as the only image.

Where we stand against it: we already have the navy field, the blooms, the
hairline rims and the restrained type scale. We do **not** have the glass
container frame, the pill navigation, the trust-badge row, or any hero visual.
Our headline is right-aligned rather than centred, and our primary button is the
blue gradient rather than the reference's white.

One decision I need from him: the reference's primary button is white. Our
identity says electric blue. I propose keeping blue as the primary and using
white only for the text, because a white button on our field reads as a
different brand.

---

## 3. Execution plan, in his phases

**Phase 1 — inspection and documentation.** This report. Nothing else.

**Phase 2 — the home page.** Rebuild the hero to his copy and the reference
register: glass container, pill nav with all ten items and a language selector,
headline, description, three buttons with real destinations, trust-badge row, a
product visual made from real screenshots of our own systems. Add the shared
features section. Rebuild the systems section with four systems, each with its
own icon, features, audience and three buttons. Gate: 390 and 1440, every asset
loaded, no dead link.

**Phase 3 — system pages and interactive demos.** Four detail pages. Then the
sandbox: a separate demo data set per system, read-only where it must be,
resettable, clearly labelled as a demo, with real navigation inside it and no
path to any real tenant's data.

**Phase 4 — pricing, quotes and the advisor.** Pricing page with the nine plans
from the database, annual computed from approved prices only, the quote form
with its ten fields and its Control inbox, then the advisor with a real
recommendation engine over the same plan data.

**Phase 5 — customer portal and Super Admin.** Support requests, cancellation
requests, profile; then the Control screens the spec names: content, FAQ,
articles, platform coupons, quotes, contact messages, notification templates,
performance reports.

**Phase 6 — security, tests, performance.** Extend the test suite to every new
route, keep the responsive gate at 36 of 36, add browser tests for the new
public pages, measure Core Web Vitals on a mid-range Android profile, and run a
full permission sweep over the new endpoints.

**Phase 7 — deployment and final verification.** Cut the self-hosted package
from the final state (not now), deploy, and walk the whole journey end to end.

Estimated shape: Phase 2 and 3 are the bulk of the visible work; Phase 4 and 5
are mostly new screens over data that already exists; Phase 6 is continuous
rather than a single block.

---

## 4. What is missing, from him or from the project

**From him:**

1. **Business plan price**: 849 as it stands in the database, or 950 as his new
   list says.
2. **Annual pricing**: is ten times monthly (two months free) approved, or should
   annual equal twelve times monthly until he decides?
3. **A payment gateway contract** if he wants online payment at launch. Without
   one, the only honest payment method is cash on delivery and the checkout will
   say so.
4. **The support WhatsApp number**, still not supplied, so no WhatsApp link is
   shown anywhere.
5. **Bosta business account and API key**; **ShipBlu production key and a pickup
   address** their coverage accepts. Both carriers stay "not connected" until a
   real call succeeds.
6. **A domain and a host.** The platform has no permanent public address; every
   temporary tunnel dies.
7. **SMTP credentials** if activation and quote notifications should reach people
   by email.
8. **A decision on the three open prompt questions** from the earlier build:
   customer password reset channel, the accounting shape, and marketing
   consents.

**From the project (nothing blocking, listed for honesty):**

1. No independent security review.
2. No analytics of any kind.
3. No SEO infrastructure.
4. Core Web Vitals unmeasured.
5. PostgreSQL remains a documented target, not an implementation; the product
   runs on SQLite today.

---

## 5. What I need before starting Phase 2

Only one thing: his go-ahead on this plan, and the answer to the Business price
question, since the pricing page will show it.
