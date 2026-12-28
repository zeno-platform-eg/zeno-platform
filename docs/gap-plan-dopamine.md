# ZENO — gap plan against the DOPAMINE inventory

Source: the inventory File, *DOPAMINE, every screen* (78 captures, 28 Dec 2026),
closing section "What a merchant expects, and what is easy to leave out" — the
seventeen items.

Method: each item was checked against this codebase, not against memory. A line
sits in bucket A only where a named test proves it. Everything else is in B or C.

Counts: **A 5, B 7, C 5.** Two of the seventeen are half-built and are split, so
the numbers add to nineteen lines against seventeen items.

---

## Bucket A — built, and a test proves it

| # | Item | What exists | Proof |
| --- | --- | --- | --- |
| 17a | Plans as data | Plans carry price, currency, cycle, features and which systems they include; all editable in Control without code | `plan entitlements are read from the database`, `a price change is audited and does not rewrite existing subscriptions` |
| 17b | Invoices and manual recording | Invoices are issued per tenant, listed for the merchant, and settled by an admin action | `the Founder can issue a subscription invoice for a tenant`, `the tenant billing page lists invoices and plan changes` |
| 17c | Audit log of sensitive actions | Append-only log with actor, event, entity, outcome, filterable | `the audit log is queryable and records the whole flow`, `the audit log filters by actor and date` |
| 17d | Notifications with read receipts | `notifications` carries `read_at`, the merchant has a notification centre | `the notification centre shows one row per event` |
| 17e | Tenant isolation and permission checks | Every sensitive route checks permission on the server; a tenant cannot read another | `a tenant user cannot read another tenant through the API`, `a tenant member without permission is refused, and it is audited`, `a platform-only API route rejects a tenant session` |

Also already true and worth saying plainly: suspension that freezes a workspace
(`suspending a tenant is audited and locks the workspace`), trial expiry that
preserves data (`a trial expires server-side and preserves all data`), consented
support access with an expiry (`platform support has no access until the tenant
approves`, `support access expires automatically`).

What is **not** claimed in bucket A: Supabase provisioning and install jobs. We
do not run one database per tenant in Supabase; we run one platform database
with isolation enforced in queries. The equivalent capability, creating a tenant
with its own workspace, is built and tested. Replacing that with per-tenant
Supabase projects is a different architecture and would be a rebuild, not a gap
to fill.

---

## Bucket B — built, but thin or missing the edge cases

| # | Item | What exists | What is missing | What it gives him | Depends on | Ships without a third party? |
| --- | --- | --- | --- | --- | --- | --- |
| 1b | Four logins (owner / staff / merchant / courier) | Owner and staff sign-in, separate Ship sign-in, roles and permissions | A merchant portal and a courier portal inside a shipping tenant, each its own login and screen set | The courier gets a phone screen; the merchant sees his own orders and what he is owed | Nothing | Yes |
| 2 | Permission matrix | Roles → permissions, enforced server-side and audited | Per-user عرض / إضافة / تعديل / حذف checkboxes per section | "Staff" stops being one blob | Nothing | Yes |
| 3 | Money that belongs to someone else | Settlement carries COD expected, collected, shipping cost, COD fee, commission, net due, difference | A courier commission ledger and a merchant running balance carried across settlements | The office can answer "what do I owe this merchant" without a spreadsheet | Nothing | Yes |
| 5 | Refusal split by who pays shipping | Returns as numbered documents with stock returned; shipment return states | Two refusal statuses tied to who pays the return shipping | In COD the difference decides who eats the cost | Nothing | Yes |
| 6 | Per-merchant price and opening balance | Zone pricing with per-zone fee, COD fee, who pays, weight rules | A price set per merchant, and an opening balance so the ledger starts from a real number | The merchant's ledger begins where his paper one ended | Nothing | Yes |
| 8 | Settlement that locks and resets | Settlement over a period with lines, difference and transfer reference | Locking the settled orders and rolling the merchant's open balance into a new cycle | A closed month stays closed | Nothing | Yes |
| 13 | Public API and signed webhooks | `/api/v1` with session auth, 57 endpoints; inbound carrier webhooks | Per-tenant API keys with an `x-api-key` header, and outbound webhooks with a signing secret and an event list | His shop or his developer can push orders in and receive status out | Nothing | Yes |
| 14 | Defaults that encode the business | Zone defaults, platform settings, currency | Default commission, default product price, delivery days, maintenance mode, fixed footer | Nobody has to decide these per order | Nothing | Yes |
| 17f | Invoice payment method and reference | Invoice with amount, status, due date | Payment method (transfer / wallet) and a transaction reference on the invoice, plus a payment-stop date that freezes a tenant | This is the honest alternative to a payment gateway, and the lever that stops a non-payer | Nothing | Yes |

---

## Bucket C — not built at all

| # | Item | What it gives him | Depends on | Ships without a third party? |
| --- | --- | --- | --- | --- |
| 4 | Partial payment as a real state | An order can be partly collected, with the remainder tracked on its own screen | Nothing | Yes |
| 7 | Courier day close with variance | Orders, deliveries, collected, commission, required, handed in, short and over, per courier per day | Nothing (needs the courier portal from 1b first) | Yes |
| 9 | A written archive rule | The courier's phone stays usable after a week | Nothing | Yes |
| 10 | Custom statuses that carry rules | A tenant adds statuses; each declares its collection method, whether it counts as completed, and whether commission applies | Nothing | Yes |
| 11 | Accounts, movements, transfers, withdrawal requests | Cash boxes and bank accounts as objects, with transfers between them and a withdrawal queue | Nothing | Yes |
| 12 | Bulk paper intake (up to 150 invoice photos) plus waybill extraction | The office's real input is a stack of paper; this is the feature that saves the most hours | **An OCR provider** (Google Vision, Mindee, or similar) | **No — needs a key he must buy** |
| 15 | Map plus courier location sharing | Live location and a map of the round | **A Mapbox key** | **No — needs his key** |
| 16 | A guide per role, plus an assistant | Onboarding without a phone call; an assistant answering in Egyptian Arabic | Nothing for the written guide; an LLM provider if the assistant answers free text | Guide yes, assistant no |

---

## What stalls on him rather than on us

Three, and only three:

1. **A Mapbox key** for the map and live location. Without it that screen cannot
   exist honestly, and I will not ship a picture of a map.
2. **An OCR provider key** for the bulk paper intake. This is the single most
   valuable item in bucket C for a real shipping office, and it is also the only
   one I cannot start without him.
3. **A carrier contract** (Bosta business account, ShipBlu production key) for
   real shipments and settlements from a live carrier. The carrier layer exists
   and is tested against ShipBlu's documented API, but nothing can be marked
   connected until a real call succeeds.

Not needed: a payment provider. The inventory confirms the honest model is bank
transfer or wallet, an invoice the merchant can see, a reference he enters, and
the Founder confirming it in Control. That is bucket B item 17f and it ships
without anyone signing a gateway contract.

Still missing from him and blocking nothing today: the support WhatsApp number.

---

## Sequencing, if he says the product comes before the website

1. **1b and 2** (merchant and courier portals, permission matrix). Without these
   a shipping tenant cannot run a real office, whatever else is built.
2. **17f** (invoice method, reference, payment-stop date). This closes the
   subscription journey without a gateway.
3. **3, 6, 8** (money ownership, per-merchant pricing, settlement locking). These
   three are one piece of work: the merchant ledger.
4. **4, 5, 7, 9, 10** (partial payment, refusal split, courier day close, archive
   rule, custom statuses). The courier's day and the office's edge cases.
5. **13, 14** (public API with per-tenant keys and signed webhooks, defaults).
6. **11** (accounts, transfers, withdrawals).
7. **16** (role guide), then **12 and 15** when the two keys exist.

If he says the website comes first, the hero is ready for his eyes and Phase 2
continues; the product gaps wait without decaying, because none of them is
blocked by anything but time and two keys.
