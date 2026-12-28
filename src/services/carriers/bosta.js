'use strict';
/**
 * Bosta adapter, written against Bosta's own published documentation
 * (docs.bosta.co, read 28 Dec 2026):
 *
 *   POST https://app.bosta.co/api/v2/deliveries?apiVersion=1   create a delivery
 *   header: Authorization: <API KEY>                            (their key page)
 *   webhook body: { _id, trackingNumber, state, type, cod, timeStamp,
 *                   exceptionReason, exceptionCode, businessReference,
 *                   numberOfAttempts }
 *   states and exception codes: the tables on their webhook page
 *
 * Nothing here is invented. Where their documentation does not describe an
 * endpoint, the method is simply absent, and the carrier interface reports that
 * the carrier does not document it — it is not stubbed with a fake success.
 */
const CARRIER = 'bosta';
const crypto = require('node:crypto');

const BASE = 'https://app.bosta.co/api/v2';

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

async function call({ apiKey, method, path, body }) {
  if (!apiKey) return { status: 0, ok: false, json: null, raw: '', error: 'No API key is stored for Bosta' };
  const headers = { Authorization: apiKey, accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let response;
  let raw = '';
  try {
    response = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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
 * The cheapest honest proof that a key works: ask their delivery list for one
 * row. Their documentation covers GET /deliveries; a 401 here is the key being
 * wrong, and that is reported as it is.
 */
async function testConnection({ apiKey }) {
  const result = await call({ apiKey, method: 'GET', path: '/deliveries?page=1&limit=1' });
  return { ...result, ok: result.ok };
}

function buildOrderBody({ order, city, zoneId, districtId = null, webhookUrl = null, packageSize = 'SMALL', businessLocationId = null }) {
  const body = {
    type: ORDER_TYPES.deliver,
    cod: order.payment_method === 'cod' ? Number(order.total) : 0,
    businessReference: businessReferenceFor(order.id),
    dropOffAddress: {
      city: city || order.city,
      zoneId: Number(zoneId) || undefined,
      districtId: districtId ? Number(districtId) : undefined,
      firstLine: order.address
    },
    receiver: {
      firstName: String(order.customer_name || '').split(' ')[0] || order.customer_name,
      lastName: String(order.customer_name || '').split(' ').slice(1).join(' ') || '-',
      phone: localPhone(order.phone)
    },
    specs: {
      packageType: packageSize,
      packageDetails: { description: order.number, itemsCount: 1 }
    }
  };
  if (businessLocationId) body.businessLocationId = businessLocationId;
  if (webhookUrl) body.webhookUrl = webhookUrl;
  return body;
}

async function createDeliveryOrder({ apiKey, order, city, zoneId, districtId, webhookUrl, packageSize, businessLocationId }) {
  const body = buildOrderBody({ order, city, zoneId, districtId, webhookUrl, packageSize, businessLocationId });
  const result = await call({ apiKey, method: 'POST', path: '/deliveries?apiVersion=1', body });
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

async function getOrder({ apiKey, carrierOrderId }) {
  return call({ apiKey, method: 'GET', path: `/deliveries/${encodeURIComponent(carrierOrderId)}` });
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
  STATE_MAP,
  EXCEPTION_REASONS,
  ORDER_TYPES,
  mapState,
  mapStatus,
  businessReferenceFor,
  buildOrderBody,
  parseWebhook,
  testConnection,
  createDeliveryOrder,
  getOrder
};
