'use strict';
/**
 * Bosta adapter, written against Bosta's own published documentation
 * (docs.bosta.co, read 28 Dec 2026) and checked against the live API:
 *
 *   GET  /cities                                  public; the city list
 *   GET  /cities/{cityId}/districts               public; zones + districts
 *   GET  /cities/{cityId}/zones                   public; the city's zones
 *   POST /deliveries?apiVersion=1                 create a delivery
 *   POST /deliveries/search                       read deliveries by tracking number
 *   POST /deliveries/mass-awb                     the air waybill PDF; body
 *                                                 { trackingNumbers, requestedAwbType, lang }
 *   GET  /pickups                                 the account's pickups
 *   header: Authorization: <API KEY>              (their key page)
 *   webhook body: { _id, trackingNumber, state, type, cod, timeStamp,
 *                   exceptionReason, exceptionCode, businessReference,
 *                   numberOfAttempts }
 *   states and exception codes: the tables on their webhook page
 *
 * What Bosta does not serve is not called. There is no governorate-level route
 * and no GET /deliveries list or GET /deliveries/{id}: a path they do not serve
 * answers 404 before any authentication happens, which is exactly how the old
 * adapter failed. The coverage tree is cities -> districts (there is no
 * governorate level), and a delivery is read through /deliveries/search, not by
 * fetching an id; their single-delivery read is
 * GET /deliveries/business/{trackingNumber}.
 *
 * Bosta publishes no sandbox, so this adapter has one environment and the
 * connection is stored as production whatever the form posts.
 */
const CARRIER = 'bosta';
const crypto = require('node:crypto');
const hosts = require('./hosts');

/**
 * Their state codes, as published. ZENO keeps five states, so several of theirs
 * collapse into one of ours; the raw code is always stored alongside.
 */
const STATE_MAP = {
  10: { status: 'pending', label: 'Pickup requested' },
  11: { status: 'pending', label: 'Waiting for route' },
  20: { status: 'pending', label: 'Route assigned' },
  21: { status: 'out_for_delivery', label: 'Picked up from business' },
  22: { status: 'out_for_delivery', label: 'Picking up from consignee' },
  23: { status: 'out_for_delivery', label: 'Picked up from consignee' },
  24: { status: 'pending', label: 'Received at warehouse' },
  25: { status: 'pending', label: 'Fulfilled' },
  30: { status: 'out_for_delivery', label: 'In transit between hubs' },
  40: { status: 'out_for_delivery', label: 'Picking up (cash collection)' },
  41: { status: 'out_for_delivery', label: 'Picked up' },
  45: { status: 'delivered', label: 'Delivered' },
  46: { status: 'refused', label: 'Returned to business' },
  47: { status: 'postponed', label: 'Exception' },
  48: { status: 'refused', label: 'Terminated' },
  49: { status: 'refused', label: 'Canceled' },
  60: { status: 'refused', label: 'Returned to stock' },
  100: { status: 'refused', label: 'Lost' },
  101: { status: 'refused', label: 'Damaged' },
  102: { status: 'postponed', label: 'Investigation' },
  103: { status: 'postponed', label: 'Awaiting your action' },
  104: { status: 'refused', label: 'Archived' },
  105: { status: 'postponed', label: 'On hold' }
};

/** Their exception (NDR) codes, mapped onto ZENO's own failure reasons. */
const EXCEPTION_REASONS = {
  1: 'customer_unreachable',
  2: 'wrong_address',
  3: 'postponed',
  4: 'customer_refused',
  5: 'wrong_address',
  6: 'customer_refused',
  7: 'customer_unreachable',
  8: 'customer_refused',
  12: 'area_unreachable',
  13: 'wrong_address',
  14: 'wrong_address',
  20: 'wrong_address',
  21: 'postponed',
  22: 'wrong_address',
  23: 'customer_unreachable',
  24: 'customer_refused',
  25: 'customer_unreachable',
  26: 'other',
  27: 'other',
  28: 'other',
  29: 'other',
  30: 'other',
  100: 'other',
  101: 'other'
};

/** Their order types, by the codes their create-delivery page documents. */
const ORDER_TYPES = { deliver: 10, cash_collection: 15, exchange: 30, customer_return: 25 };

/**
 * The package sizes their create page accepts, in the order the ZENO form's
 * 1–4 sizes climb. Their vocabulary is words, not numbers: sending the form's
 * number straight through is a rejected order.
 */
const PACKAGE_TYPES = { 1: 'SMALL', 2: 'MEDIUM', 3: 'LARGE', 4: 'Heavy Bulky' };
/**
 * Their create page lists the package types in this spelling: "SMALL" -
 * "MEDIUM" - "LARGE" - "Light Bulky" - "Heavy Bulky". The same page's example
 * shows "Small" once, and the v2.0.0 reference splits the list into a `size`
 * field (the five above) and a `packageType` field (Parcel, Document, Light
 * Bulky, Heavy Bulky), so the parcel kinds are accepted here too and passed
 * through in the caller's spelling.
 */
const ACCEPTED_PACKAGE_TYPES = ['Parcel', 'Document', 'SMALL', 'MEDIUM', 'LARGE', 'Light Bulky', 'Heavy Bulky'];

function mapState(code) {
  const entry = STATE_MAP[Number(code)];
  return entry ? entry.status : 'pending';
}

function mapStatus(value) {
  // ZENO's carrier interface asks for mapStatus(text); Bosta speaks in codes, so
  // a text state is matched against the published labels first and then treated
  // as a code.
  const numeric = Number(value);
  if (!Number.isNaN(numeric) && STATE_MAP[numeric]) return STATE_MAP[numeric].status;
  const wanted = String(value || '').toLowerCase();
  const hit = Object.values(STATE_MAP).find((entry) => entry.label.toLowerCase() === wanted);
  return hit ? hit.status : 'pending';
}

function localPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('20') && digits.length === 12) return `0${digits.slice(2)}`;
  return digits;
}

/** Their idempotency story is a business reference, so it is derived from the
 *  order and stays the same across retries. */
function businessReferenceFor(orderId) {
  const hex = crypto.createHash('sha256').update(`zeno-order:${orderId}`).digest('hex');
  return `ZENO-${hex.slice(0, 12)}`;
}

/**
 * Their list endpoints wrap rows differently: /cities nests them under
 * data.list, while /cities/{id}/districts returns the array as data itself.
 * One reader for both, so no caller has to guess.
 */
function rowsOf(payload) {
  const data = payload && payload.data !== undefined ? payload.data : payload;
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.list)) return data.list;
  return [];
}

function packageTypeFor(size) {
  const text = String(size === undefined || size === null ? '' : size).trim();
  const known = ACCEPTED_PACKAGE_TYPES.find((entry) => entry.toLowerCase() === text.toLowerCase());
  if (known) return known;
  return PACKAGE_TYPES[Math.round(Number(text))] || PACKAGE_TYPES[1];
}

async function call({ apiKey, environment, method, path, body }) {
  if (!apiKey) return { status: 0, ok: false, json: null, raw: '', error: 'No API key is stored for Bosta', endpoint: path, method };
  const base = hosts.baseUrl(CARRIER, environment);
  const headers = { Authorization: apiKey, accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let response;
  let raw = '';
  try {
    response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    raw = await response.text();
  } catch (err) {
    return { status: 0, ok: false, json: null, raw: '', error: `Network error: ${err.message}`, endpoint: path, method };
  }
  let json = null;
  try {
    json = JSON.parse(raw);
  } catch (_) {
    json = null;
  }
  // Their own error body says what went wrong; HTTP 401 alone would hide it.
  const carrierMessage = json && json.success === false && json.message ? ` — ${json.message}` : '';
  return {
    status: response.status,
    ok: response.ok,
    json,
    raw,
    error: response.ok ? null : `HTTP ${response.status}${carrierMessage}`,
    endpoint: path,
    method
  };
}

/**
 * The cheapest honest proof that a key works.
 *
 * Bosta answers 401 for a key it does not accept, before it looks at the
 * request at all, so the probe has to be a call that is well formed enough to
 * answer 2xx once the key passes. Two reads qualify and neither creates
 * anything: a search for a tracking number that cannot exist, and the account's
 * pickup list. The first that answers 2xx is the proof; a 401 or 403 anywhere
 * is the key being wrong, and a 4xx from both is the key passing authentication
 * with a call Bosta rejected, which is said in those words instead of being
 * reported as a bad key.
 */
async function testConnection({ apiKey, environment }) {
  const cities = await call({ apiKey, environment, method: 'GET', path: '/cities' });
  const cityCount = cities.ok ? rowsOf(cities.json).length : null;
  const probes = [
    { method: 'POST', path: '/deliveries/search', body: { trackingNumbers: '0' } },
    { method: 'GET', path: '/pickups?page=1&limit=1' }
  ];
  let rejected = null;
  let last = null;
  for (const probe of probes) {
    const answer = await call({ apiKey, ...probe });
    last = answer;
    if (answer.ok) {
      return { ...answer, ok: true, endpoint: probe.path, cities: cityCount, cities_status: cities.status, error: null };
    }
    if (answer.status === 401 || answer.status === 403) {
      rejected = answer;
      break;
    }
  }
  const failed = rejected || last;
  const authRejected = !!rejected;
  return {
    ...failed,
    ok: false,
    endpoint: failed.endpoint,
    cities: cityCount,
    cities_status: cities.status,
    error: authRejected
      ? `HTTP ${failed.status} — Bosta rejected the API key`
      : `${failed.error || `HTTP ${failed.status}`} (the key passed authentication; Bosta rejected the call)`
  };
}

function buildOrderBody({ order, city, districtId = null, zoneId = null, webhookUrl = null, webhookHeaders = null, packageSize = 1, businessLocationId = null }) {
  const address = {
    // Their address format wants the city name from their own city list, and
    // string ids: their zone and district ids look like "qWckBs-T7", so a
    // Number() round trip would silently drop them.
    city: city || order.city || undefined,
    firstLine: order.address
  };
  if (districtId) address.districtId = String(districtId);
  if (zoneId) address.zoneId = String(zoneId);
  if (order.city && city && order.city !== city) address.secondLine = order.city;

  const body = {
    type: ORDER_TYPES.deliver,
    cod: order.payment_method === 'cod' ? Number(order.total) : 0,
    businessReference: businessReferenceFor(order.id),
    dropOffAddress: address,
    receiver: {
      firstName: String(order.customer_name || '').split(' ')[0] || order.customer_name,
      lastName: String(order.customer_name || '').split(' ').slice(1).join(' ') || '-',
      phone: localPhone(order.phone)
    },
    specs: {
      packageType: packageTypeFor(packageSize),
      packageDetails: { description: order.number, itemsCount: 1 }
    }
  };
  if (businessLocationId) body.businessLocationId = businessLocationId;
  if (webhookUrl) {
    body.webhookUrl = webhookUrl;
    if (webhookHeaders) body.webhookCustomHeaders = webhookHeaders;
  }
  return body;
}

async function createDeliveryOrder({ apiKey, environment, order, city, districtId, zoneId, webhookUrl, webhookHeaders, packageSize, businessLocationId }) {
  const body = buildOrderBody({ order, city, districtId, zoneId, webhookUrl, webhookHeaders, packageSize, businessLocationId });
  const result = await call({ apiKey, environment, method: 'POST', path: '/deliveries?apiVersion=1', body });
  const payload = result.json || {};
  const data = payload.data || payload;
  return {
    ...result,
    orderId: data && data._id ? String(data._id) : null,
    trackingNumber: data && data.trackingNumber ? String(data.trackingNumber) : null,
    status: data && data.state !== undefined ? String(data.state) : null,
    requestBody: body
  };
}

/**
 * One delivery, by tracking number. Bosta has no GET /deliveries/{id} — it
 * reads through a search, which returns the same delivery object.
 */
async function getOrder({ apiKey, environment, trackingNumber, carrierOrderId }) {
  const wanted = trackingNumber || carrierOrderId;
  if (!wanted) {
    return { status: 0, ok: false, json: null, raw: '', error: 'No tracking number is stored for this shipment', endpoint: '/deliveries/search' };
  }
  const result = await call({ apiKey, environment, method: 'POST', path: '/deliveries/search', body: { trackingNumbers: String(wanted) } });
  const rows = rowsOf(result.json);
  const delivery = rows[0] || (result.json && result.json.data && !Array.isArray(result.json.data) ? result.json.data : null);
  return {
    ...result,
    delivery,
    state: delivery && delivery.state !== undefined ? delivery.state : null,
    statusText: delivery && delivery.state ? (STATE_MAP[Number(delivery.state)] || {}).label || null : null
  };
}

/**
 * The air waybill. Bosta prints it with POST /deliveries/mass-awb and a JSON
 * body, which is what their "Print Air Waybill" page and the v2.0.0 reference
 * both describe; the GET with a query string the old adapter sent is not a form
 * they document. Fifty waybills or fewer come back as the PDF itself (their
 * page says base64, so a base64 body is decoded), and a longer request comes
 * back as "we will email it" - handed to the caller as the carrier's own words
 * instead of as a broken file.
 */
function pdfFromBase64(text) {
  const at = text.indexOf('JVBERi'); // a base64 PDF always starts with '%PDF'
  if (at === -1) return null;
  const run = text.slice(at).match(/^[A-Za-z0-9+/=]+/);
  if (!run) return null;
  const bytes = Buffer.from(run[0], 'base64');
  return bytes.length > 4 && bytes.slice(0, 4).toString() === '%PDF' ? bytes : null;
}

async function downloadLabel({ apiKey, environment, trackingNumber }) {
  const path = '/deliveries/mass-awb';
  if (!apiKey) return { status: 0, ok: false, bytes: Buffer.alloc(0), contentType: '', error: 'No API key is stored for Bosta', endpoint: path, method: 'POST' };
  if (!trackingNumber) return { status: 0, ok: false, bytes: Buffer.alloc(0), contentType: '', error: 'No tracking number is stored for this shipment', endpoint: path, method: 'POST' };
  const body = { trackingNumbers: String(trackingNumber), requestedAwbType: 'A4', lang: 'ar' };
  const base = hosts.baseUrl(CARRIER, environment);
  let response;
  let raw;
  try {
    response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { Authorization: apiKey, 'content-type': 'application/json', accept: 'application/pdf, application/json' },
      body: JSON.stringify(body)
    });
    raw = Buffer.from(await response.arrayBuffer());
  } catch (err) {
    return { status: 0, ok: false, bytes: Buffer.alloc(0), contentType: '', error: `Network error: ${err.message}`, endpoint: path, method: 'POST' };
  }
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    return { status: response.status, ok: false, bytes: Buffer.alloc(0), contentType, error: `HTTP ${response.status}`, preview: raw.toString('utf8').slice(0, 300), endpoint: path, method: 'POST' };
  }
  const isPdf = raw.slice(0, 4).toString() === '%PDF';
  const bytes = isPdf
    ? raw
    : pdfFromBase64(raw.toString('utf8')) || (contentType.includes('pdf') ? raw : Buffer.alloc(0));
  if (!bytes.length) {
    return { status: response.status, ok: false, bytes: Buffer.alloc(0), contentType, error: 'the carrier answered with something that is not a PDF', preview: raw.toString('utf8').slice(0, 300), endpoint: path, method: 'POST' };
  }
  return { status: response.status, ok: true, bytes, contentType: contentType || 'application/pdf', error: null, preview: null, endpoint: path, method: 'POST' };
}

/**
 * The carrier's own coverage: every city, and each city's districts.
 *
 * Bosta has no governorate level. Their city is the governorate-sized unit
 * (its code is the governorate code, EG-02 for Alexandria) and their districts
 * carry both the zone and the district a delivery address needs, each with
 * pickup and drop-off availability. Rows are returned in the shape ZENO's
 * carrier_coverage table stores, so a merchant's zone can point at a real
 * district instead of a name typed by hand.
 */
async function listCoverage({ apiKey, environment }) {
  const cities = await call({ apiKey, environment, method: 'GET', path: '/cities' });
  if (!cities.ok) throw new Error(`تعذر قراءة مدن الشركة — ${cities.error}`);
  const cityRows = rowsOf(cities.json);
  const rows = [];
  const calls = [{ endpoint: '/cities', status: cities.status, raw: cities.raw, error: cities.error }];
  for (const city of cityRows) {
    const districts = await call({ apiKey, method: 'GET', path: `/cities/${encodeURIComponent(city._id)}/districts` });
    calls.push({ endpoint: `/cities/${city._id}/districts`, status: districts.status, raw: districts.raw, error: districts.error });
    if (!districts.ok) continue;
    for (const district of rowsOf(districts.json)) {
      rows.push({
        governorate_id: city._id,
        governorate: city.name,
        city_id: district.zoneId || city._id,
        city: district.zoneName || city.name,
        zone_id: district.districtId || null,
        zone_name: district.districtName || null
      });
    }
  }
  return { rows, cities: cityRows.length, calls };
}

/**
 * Their webhook body, turned into the shape the rest of ZENO already speaks.
 * `state` is a code, `timeStamp` is milliseconds, and a delivery exception
 * carries the reason code that maps onto a ZENO failure reason.
 */
function parseWebhook(payload) {
  const body = payload || {};
  const stateCode = body.state === undefined || body.state === null ? null : Number(body.state);
  const status = stateCode === null ? 'pending' : mapState(stateCode);
  const occurredAt = body.timeStamp ? new Date(Number(body.timeStamp)).toISOString() : null;
  const exceptionReason = body.exceptionCode ? EXCEPTION_REASONS[Number(body.exceptionCode)] || 'other' : null;
  return {
    trackingNumber: body.trackingNumber === undefined || body.trackingNumber === null ? null : String(body.trackingNumber),
    merchantOrderReference: body.businessReference || null,
    statusRaw: stateCode === null ? String(body.state || '') : `state_${stateCode}`,
    status,
    occurredAt,
    message: body.exceptionReason || null,
    exceptionReason,
    attempts: body.numberOfAttempts === undefined ? null : Number(body.numberOfAttempts),
    cod: body.cod === undefined ? null : Number(body.cod)
  };
}

module.exports = {
  CARRIER,
  name: 'Bosta',
  nameAr: 'بوسطة',
  environments: ['production'],
  // Their address needs a district, not a free-text zone: the merchant picks
  // one of Bosta's own districts, and that id is what the connection stores.
  addressKind: 'district',
  // Their webhook is set in Bosta's own dashboard, not through an API: the
  // platform hands the merchant an address and a secret to paste there.
  webhookSetup: 'manual',
  STATE_MAP,
  EXCEPTION_REASONS,
  ORDER_TYPES,
  PACKAGE_TYPES,
  ACCEPTED_PACKAGE_TYPES,
  mapState,
  mapStatus,
  packageTypeFor,
  rowsOf,
  businessReferenceFor,
  buildOrderBody,
  parseWebhook,
  testConnection,
  createDeliveryOrder,
  getOrder,
  downloadLabel,
  listCoverage
};
