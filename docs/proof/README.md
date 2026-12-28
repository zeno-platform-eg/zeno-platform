# ShipBlu integration proof — 28 Dec 2026

Everything here came back from ShipBlu's own sandbox API
(`https://api.staging.shipblu.com/api/v1`) on the account created today. The API
key is not in this folder and is not in any message: it is in the vault under
"ShipBlu sandbox API key". In every saved file the Authorization header is
masked.

## Account

- Merchant app: https://merchant.staging.shipblu.com (sandbox)
- Store name on the account: ZENO · zone: Markaz Banha (id 216), Banha (9),
  Qalyubia (5) · monthly volume 1 · industry Mixed
- Sign-in runs on ShipBlu's own identity provider, deliveryco.eu.auth0.com

## Calls, in order

| File | Call | Result |
| --- | --- | --- |
| `01-governorates.json` | `GET /governorates/` | 200, 27 governorates |
| `02-cities-qalyubia.json` | `GET /governorates/5/cities/` | 200, Banha = city 9 |
| `03-zones-banha.json` | `GET /cities/9/zones/` | 200, Markaz Banha = zone 216 |
| `04-list-orders-for-reference.json` | `GET /delivery-orders/?tracking_number=…` | 200 |
| `05-order-detail-zeno-shipment.json` | `GET /delivery-orders/205000/` | 200 — tracking 1511213175691, status `created`, cash 629 EGP, zone 216, 1 tracking event |
| `06-cancel-orphan-204998.json` | `POST /tracking/` | **400 — "Your zone is currently uncovered. Please, contact support!"** |
| `07-verify-orphan-cancelled.json` | `GET /delivery-orders/204998/` | 200 — still `created` |
| `08-waybill-page.html` | ZENO waybill for the shipment | printed from ZENO |

The delivery order was created through ZENO itself (shipping desk → "create a
shipment from an order"), not by curl: order S-259536-YUU → ShipBlu order 205000
→ waybill 1511213175691, stored on the shipment row `shp_d5db7071f7de5d0bf27eb5a6`
and printed on the waybill page.

## What the carrier refused, and why it matters

1. `Idempotency-Key` must be a **UUID**. The first attempt sent `zeno-<order id>`
   and ShipBlu answered 400 with exactly that message. The adapter now derives a
   stable UUID from the order id.
2. The phone must be the **local 11-digit** form. `+201277889900` was rejected in
   spirit by their example set; the adapter converts it to `01277889900`.
3. The carrier's status vocabulary is its own (`created`, `pickup_requested`,
   `delivery_attempted`, …). ZENO stores five states, so there is an explicit map
   in `src/services/carriers/shipblu.js` and anything unknown stays `pending`
   rather than being guessed.
4. **Pickup is not offered in Banha.** The dashboard says so on sign-in, and the
   cancel attempt returned "Your zone is currently uncovered". Delivery orders can
   be created and tracked for this zone; collection from it is not available yet.

## Known untidiness

Order **204998 / tracking 1511559338672** is a real order at ShipBlu that ZENO
does not reference: it was created while the local status mapping was still wrong
(the insert failed after the carrier had accepted the parcel). It cannot be
cancelled from the API in this zone ("zone currently uncovered"), so it needs
ShipBlu support to remove, or a zone that has pickup coverage.
