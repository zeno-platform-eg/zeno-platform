'use strict';
/**
 * ShipBlu adapter, written against their published documentation.
 *
 * Endpoints and the request body below are copied from ShipBlu's own docs
 * (docs.shipblu.com/tutorial, read 28 Dec 2026), not guessed:
 *   GET  /governorates/                        coverage
 *   POST /delivery-orders/                     create a delivery order
 *   GET  /delivery-orders/<id>/                detail, including tracking_events
 *   POST /tracking/                            move an order's status
 *   GET  /orders/shipping-label/?tracking_numbers=…&type=pdf
 *
 * Nothing in this file pretends a call succeeded. Every method returns the
 * carrier's own status code and raw body, and the caller stores both.
 */
const ENVIRONMENTS = {
  staging: 'https://api.staging.shipblu.com/api/v1',
  production: 'https://api.shipblu.com/api/v1'
};

const CARRIER = 'shipblu';
const crypto = require('node:crypto');

/**
 * ShipBlu requires the Idempotency-Key to be a UUID. Deriving it from the order
 * id keeps it stable across retries, so a retried create cannot make a second
 * parcel, without storing yet another column.
 */
function idempotencyFor(orderId) {
  const hex = crypto.createHash('sha256').update(`zeno-order:${orderId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The carrier's own examples use the local 11-digit form, not +20. */
function localPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('20') && digits.length === 12) return `0${digits.slice(2)}`;
  return digits;
}

function baseUrl(environment) {
  return ENVIRONMENTS[environment] || ENVIRONMENTS.staging;
}

async function call({ apiKey, environment, method, path, body, idempotencyKey }) {
  if (!apiKey) {
    return { status: 0, ok: false, json: null, raw: '', error: 'No API key is stored for ShipBlu' };
  }
  const headers = { Authorization: `Api-Key ${apiKey}`, accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const url = `${baseUrl(environment)}${path}`;
  let response;
  let raw = '';
  try {
    response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    raw = await response.text();
  } catch (err) {
    return { status: 0, ok: false, json: null, raw: '', error: `Network error: ${err.message}` };
  }
  let json = null;
  try {
    json = JSON.parse(raw);
  } catch (_) {
    json = null;
  }
  return { status: response.status, ok: response.ok, json, raw, error: response.ok ? null : `HTTP ${response.status}` };
}

/**
 * The carrier's own vocabulary, mapped onto the five states ZENO stores.
 * Anything unrecognised stays 'pending' rather than being guessed at.
 */
const STATUS_MAP = {
  created: 'pending',
  pending: 'pending',
  pickup_requested: 'pending',
  pickup_scheduled: 'pending',
  picked_up: 'out_for_delivery',
  in_transit: 'out_for_delivery',
  out_for_delivery: 'out_for_delivery',
  delivery_attempted: 'postponed',
  postponed: 'postponed',
  delivered: 'delivered',
  returned: 'refused',
  returned_to_origin: 'refused',
  rto: 'refused',
  cancelled: 'refused',
  lost: 'refused'
};

function mapStatus(value) {
  return STATUS_MAP[String(value || '').toLowerCase()] || 'pending';
}

/** The cheapest honest proof that a key works: ask for the coverage list. */
async function testConnection({ apiKey, environment }) {
  const result = await call({ apiKey, environment, method: 'GET', path: '/governorates/' });
  const count = Array.isArray(result.json) ? result.json.length : Array.isArray(result.json && result.json.results) ? result.json.results.length : null;
  return { ...result, governorates: count };
}

function buildOrderBody({ order, zoneId, packageSize }) {
  return {
    customer: {
      full_name: order.customer_name,
      phone: localPhone(order.phone),
      address: {
        line_1: order.address,
        line_2: order.city || undefined,
        zone: Number(zoneId)
      }
    },
    packages: [{ package_size: Number(packageSize) || 1, description: order.number }],
    // Cash on delivery: the carrier collects exactly what the order is worth.
    cash_amount: order.payment_method === 'cod' ? Number(order.total) : 0
  };
}

async function createDeliveryOrder({ apiKey, environment, order, zoneId, packageSize }) {
  const body = buildOrderBody({ order, zoneId, packageSize });
  const result = await call({
    apiKey,
    environment,
    method: 'POST',
    path: '/delivery-orders/',
    body,
    // The order id is the idempotency key, in the UUID form the carrier requires:
    // a retry cannot create a second parcel.
    idempotencyKey: idempotencyFor(order.id)
  });
  const payload = result.json || {};
  return {
    ...result,
    orderId: payload.id ? String(payload.id) : null,
    trackingNumber: payload.tracking_number ? String(payload.tracking_number) : null,
    status: payload.status || null,
    requestBody: body
  };
}

async function getOrder({ apiKey, environment, carrierOrderId }) {
  return call({ apiKey, environment, method: 'GET', path: `/delivery-orders/${encodeURIComponent(carrierOrderId)}/` });
}

async function shippingLabelUrl({ apiKey, environment, trackingNumber }) {
  return call({
    apiKey,
    environment,
    method: 'GET',
    path: `/orders/shipping-label/?tracking_numbers=${encodeURIComponent(trackingNumber)}&type=pdf`
  });
}


/**
 * The events ShipBlu documents as webhook-capable (docs.shipblu.com/webhooks).
 * Statuses outside this list are not pushed and are read with the API instead.
 */
const WEBHOOK_EVENTS = [
  'out_for_pickup', 'picked_up', 'in_transit', 'en_route', 'out_for_delivery',
  'delivery_attempted', 'delivered', 'return_to_origin', 'out_for_return',
  'return_attempted', 'return_postponed', 'returned', 'cancelled', 'cod_change',
  'forfeited', 'in_processing'
];

/**
 * Register our endpoint. The carrier does not sign its payloads, so the only
 * proof of origin is a header value we choose; it goes in `headers`, which the
 * API expects as a JSON object encoded as a string.
 */
async function registerWebhook({ apiKey, environment, endpoint, headers, remoteId }) {
  const body = {
    endpoint,
    subscribed_to: WEBHOOK_EVENTS,
    headers: JSON.stringify(headers || {})
  };
  if (remoteId) {
    return call({ apiKey, environment, method: 'PATCH', path: `/webhooks/${encodeURIComponent(remoteId)}/`, body });
  }
  return call({ apiKey, environment, method: 'POST', path: '/webhooks/', body });
}

async function listWebhooks({ apiKey, environment }) {
  return call({ apiKey, environment, method: 'GET', path: '/webhooks/' });
}

async function testWebhook({ apiKey, environment, remoteId }) {
  return call({ apiKey, environment, method: 'POST', path: `/webhooks/${encodeURIComponent(remoteId)}/test/`, body: {} });
}

async function webhookDeliveryLog({ apiKey, environment, remoteId }) {
  return call({ apiKey, environment, method: 'GET', path: `/webhooks/${encodeURIComponent(remoteId)}/events/` });
}


/**
 * The carrier's own label document. Their documented endpoint answers with the
 * PDF itself, not JSON, so this reads bytes; the caller stores them.
 */
async function downloadLabel({ apiKey, environment, trackingNumber }) {
  if (!apiKey) return { status: 0, ok: false, error: 'No API key is stored for ShipBlu', bytes: null, contentType: null };
  const url = `${baseUrl(environment)}/orders/shipping-label/?tracking_numbers=${encodeURIComponent(trackingNumber)}&type=pdf`;
  try {
    const response = await fetch(url, { headers: { Authorization: `Api-Key ${apiKey}` } });
    const contentType = response.headers.get('content-type') || '';
    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      status: response.status,
      ok: response.ok,
      contentType,
      bytes: response.ok ? buffer : null,
      preview: response.ok ? null : buffer.toString('utf8').slice(0, 500),
      error: response.ok ? null : `HTTP ${response.status}`
    };
  } catch (err) {
    return { status: 0, ok: false, error: `Network error: ${err.message}`, bytes: null, contentType: null };
  }
}


/** The carrier's own coverage: governorates, their cities, each city's zones. */
async function listGovernorates({ apiKey, environment }) {
  return call({ apiKey, environment, method: 'GET', path: '/governorates/' });
}

async function listCities({ apiKey, environment, governorateId }) {
  return call({ apiKey, environment, method: 'GET', path: `/governorates/${encodeURIComponent(governorateId)}/cities/` });
}

async function listZones({ apiKey, environment, cityId }) {
  return call({ apiKey, environment, method: 'GET', path: `/cities/${encodeURIComponent(cityId)}/zones/` });
}

/** ShipBlu wraps list answers in a paged envelope on some endpoints. */
function rowsOf(json) {
  if (Array.isArray(json)) return json;
  if (json && Array.isArray(json.results)) return json.results;
  if (json && Array.isArray(json.data)) return json.data;
  return [];
}

module.exports = {
  CARRIER,
  STATUS_MAP,
  mapStatus,
  idempotencyFor,
  localPhone,
  name: 'ShipBlu',
  nameAr: 'شيب بلو',
  environments: Object.keys(ENVIRONMENTS),
  baseUrl,
  testConnection,
  createDeliveryOrder,
  getOrder,
  shippingLabelUrl,
  downloadLabel,
  registerWebhook,
  listWebhooks,
  testWebhook,
  webhookDeliveryLog,
  listGovernorates,
  listCities,
  listZones,
  rowsOf,
  WEBHOOK_EVENTS,
  buildOrderBody
};
