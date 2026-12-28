# Egyptian carriers: documented APIs, checked 28 Dec 2026

Every line here comes from a page I fetched myself. Where I could not confirm a
documented API, it says so. Nothing in this file is from memory.

The rule the report applies: a carrier gets an adapter only if its own
documentation describes the calls. A carrier without public documentation is
supported by manual entry (the merchant types the waybill number and the status),
which is honest and works, rather than by a mock adapter that looks integrated.

| Carrier | Official documentation | What it covers | Can we get credentials? | Verdict |
| --- | --- | --- | --- | --- |
| **Bosta** | https://docs.bosta.co/api/ (API v2, `https://app.bosta.co/api/v2`, `Authorization` API key) | Order creation with four order types (deliver `10`, cash collection `15`, exchange `30`, customer-return pickup `25`), pickups (`POST /pickups`), webhooks configured in the merchant dashboard, tracking (separate swagger at https://tracking.bosta.co/docs/) | Yes, self-serve: the merchant dashboard → Settings → API Integration issues the key (OTP-confirmed) and registers the webhook URL | **Adapter worth building.** Public docs, key in the dashboard, no public sandbox: one environment, production |
| **ShipBlu** | https://docs.shipblu.com/ (API v1, `https://api.shipblu.com/api/v1`, `Authorization: Api-Key …`) | Full tutorial: coverage check, create delivery order, list/find orders, request pickup, update, cancel, track (webhooks recommended, plus pull by tracking number), returns, exchange an existing order, pickup and return points, idempotency, rate limits | Yes: separate sandbox with open sign-up (merchant.staging.shipblu.com) and production sign-up (business.shipblu.com); keys from the merchant app | **Adapter worth building.** The most complete public documentation of the Egyptian carriers |
| **Aramex** | https://www.aramex.com/eg/en/developers-solution-center/aramex-apis and the Shipping Services API manual (PDF, https://www.aramex.com/docs/default-source/resourses/resourcesdata/shipping-services-api-manual.pdf) | Shipping Services API (create shipment, print label, create/cancel pickup, schedule delivery, reserve shipment number ranges), Rate Calculator API, Shipments Tracking API, Location Services API (countries, cities, validation) | Not self-serve: the manual's `ClientInfo` requires UserName, Password, **AccountNumber, AccountPin**, AccountEntity, AccountCountryCode, all obtained when the contract is signed with Aramex. The manual publishes testing credentials for the test environment | **Adapter worth building**, with the credential step named to the merchant: he needs a signed Aramex account |
| **Mylerz** | https://integration.mylerz.net/Help (public API help) | `POST api/Orders/AddOrders` (service type, payment type PP/COD/CC, COD value, returns service category), `POST api/packages/TrackPackages`, `GET api/packages/GetPackageDetails`, `POST api/PickupOrder/CreatePickupOrder`, `POST api/Payment/GetPackagePaymentLink`, warehouse endpoints | Documentation is public; credentials are issued by Mylerz to the merchant account (not self-serve) | **Adapter worth building**, but the docs are terse (endpoint parameter tables, no narrative, no public sandbox) so the first integration must be tested against a real merchant account before it is called working |
| **Orbex (أوربكس)** | https://orbex-eg.com/api/docs | Last-mile delivery and COD collection for Egyptian merchants, claims store/Excel/API intake, waybill printing, COD settlement and payouts | Not established: the page I read is the product page; I could not reach a public API reference from it | **Verify before promising.** Ask Orbex for the API reference and test credentials |
| **Masar (مسار)** | https://massar-eg.co/ar/integration/api | API keys from the brand account, OpenAPI file, `GET /cities`, `POST /quote`, order creation, webhook signature verification, Node/Python starter code | Yes: keys are created in the merchant's own account (Applications → API → manage keys) | **Verify in practice.** Public, concrete docs; treat as a candidate after one real order |
| **Masarak (مسارك)** | https://masarakhub.com/developers | Base `https://api.masarakhub.com/v1/api`, `X-Api-Key`, quotes, shipment creation, status webhooks, amounts in piastres | Yes: keys from the merchant portal (Settings → API keys) | **Verify in practice.** Same as Masar: documented, needs a real test |
| **R2S (آر تو إس)** | None found | Egyptian merchants integrate with R2S through third parties (zVendo, Odoo module, eGrow), which implies an API exists, but I found no official developer portal, no public reference, and the domains I tried do not serve a site | Unknown | **No adapter.** Manual waybill entry until R2S gives us documentation and credentials |
| **J&T Express Egypt** | None found | J&T's global site lists Egypt among the countries it serves, but I found no public API documentation for Egypt, and the Egyptian domain did not respond to fetch | Unknown | **No adapter.** Manual entry until J&T Egypt supplies documentation |
| **DHL Express** | https://developer.dhl.com/api-reference/dhl-express-mydhl-api | MyDHL API: create shipment, labels, pickup, tracking; a separate unified Tracking API | Yes, self-serve developer portal account; live calls need a DHL Express account number | **Adapter possible**, but international express is not the launch need |
| **FedEx** | https://developer.fedex.com/api/en-eg/home.html | REST APIs for shipping, tracking, rates; Egypt locale on the portal | Yes, self-serve developer portal; live calls need a FedEx account | **Adapter possible**, same caveat as DHL |

## Bosta: the endpoints the adapter uses, checked against the live API

Checked on 28 Dec 2026 by calling `https://app.bosta.co/api/v2` directly. A path
that answers `Cannot GET …` is not a route at all: Express answers 404 before
authentication, so a wrong key cannot be told apart from a wrong path.

| Call | Result | Used for |
| --- | --- | --- |
| `GET /governorates/` | **404 — does not exist** | nothing; this is what the first adapter called |
| `GET /deliveries` | **404 — does not exist** | nothing |
| `GET /deliveries/{id}` | **404 — does not exist** | nothing |
| `GET /cities` | 200, public, `data.list` of 27 cities with `_id`, `name`, `nameAr`, `code` (`EG-02`), `hub` | the connection test's reachability read, and coverage |
| `GET /cities/{cityId}/districts` | 200, public, `data` array of `{ zoneId, zoneName, districtId, districtName, pickupAvailability, dropOffAvailability }` | coverage; the district a delivery address needs |
| `GET /cities/{cityId}/zones` | 200, public | not used; districts carry the zone as well |
| `POST /deliveries?apiVersion=1` | 401 without a key | create a delivery |
| `POST /deliveries/search` | 401 without a key | read a delivery by tracking number |
| `GET /deliveries/mass-awb?trackingNumbers=…` | 401 without a key | the air waybill PDF |
| `GET /pickups` | 401 without a key | the connection test's authenticated read |

The address format their "Format Bosta Address" page documents is the one the
adapter sends: `city` (their own city name), `districtId` and optional `zoneId`
as **strings** (their ids look like `qWckBs-T7`), `firstLine` over five
characters, plus optional `secondLine`, `buildingNumber`, `floor`, `apartment`.
`city`, `zoneId` or `districtId` missing is their error 3009.

## What this means for the shipping module

- Three carriers can be integrated for real, in this order: **ShipBlu** (complete
  public docs and an open sandbox), **Bosta** (public docs, key from the
  dashboard), **Aramex** (public manual, contract required), then **Mylerz**
  (public endpoint docs, credentials from the carrier).
- Orbex, Masar and Masarak are documented enough to approach, not enough to
  promise. One real order each before anything is called integrated.
- R2S and J&T Express Egypt: no verifiable documentation. The system will still
  create the shipment, store the waybill number the merchant types, and follow
  its status manually. That is a working feature, not a mock.
- Every adapter must be tested against the carrier's own sandbox or a real
  account before it is shown as connected. The connection status in the UI will
  read "not connected" until a test call succeeds, and the error log will show
  why when it fails.

## Sources, as read

- Bosta API reference (v2.0.0, API key auth): https://docs.bosta.co/api/
- Bosta order types and creation: https://docs.bosta.co/docs/how-to/create-your-first-delivery/
- Bosta pickups (`POST /pickups`): https://docs.bosta.co/docs/how-to/create-your-first-pickup/
- Bosta webhook setup from the dashboard: https://docs.bosta.co/docs/how-to/get-delivery-status-via-webhook/
- Bosta tracking swagger: https://tracking.bosta.co/docs/
- ShipBlu API basics (environments, auth, idempotency, rate limits): https://docs.shipblu.com/api-basics
- ShipBlu tutorial (order, pickup, tracking, returns, exchange, COD): https://docs.shipblu.com/tutorial
- ShipBlu API reference: https://docs.shipblu.com/api-reference
- Aramex APIs: https://www.aramex.com/eg/en/developers-solution-center/aramex-apis
- Aramex Shipping Services API manual (ClientInfo fields, testing credentials): https://www.aramex.com/docs/default-source/resourses/resourcesdata/shipping-services-api-manual.pdf
- Mylerz API help: https://integration.mylerz.net/Help
- Mylerz order creation: https://integration.mylerz.net/Help/Api/POST-api-Orders-AddOrders
- Mylerz tracking: https://integration.mylerz.net/Help/Api/POST-api-packages-TrackPackages
- Orbex: https://orbex-eg.com/api/docs
- Masar developer guide: https://massar-eg.co/ar/integration/api
- Masarak developer API: https://masarakhub.com/developers
- DHL MyDHL API: https://developer.dhl.com/api-reference/dhl-express-mydhl-api
- FedEx developer portal (Egypt): https://developer.fedex.com/api/en-eg/home.html
