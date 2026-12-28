'use strict';
/**
 * Carrier webhooks: registration, receipt and the shipment event history.
 *
 * What the carrier's own documentation says, and what this file is built on
 * (docs.shipblu.com/webhooks, read 28 Dec 2026):
 *   - ShipBlu does not sign its webhooks. The documented way to prove a request
 *     came from it is a secret header chosen by us and set when the webhook is
 *     created. We generate that value, store it encrypted, and reject anything
 *     without the exact value.
 *   - Payload: { timestamp, tracking_number, merchant_order_reference, status,
 *     customer, message }.
 *   - Webhooks "may arrive out of order or, rarely, more than once. Use
 *     tracking_number + status + timestamp to ignore duplicates, and don't move
 *     an order backwards to an older status."
 *   - Reply 2xx within 10 seconds.
 */
const nodeCrypto = require('node:crypto');
const db = require('../../db');
const security = require('../../core/security');
const audit = require('../../core/audit');
const crypto = require('./crypto');
const shipblu = require('./shipblu');
const bosta = require('./bosta');

// A carrier that registers through its own API gets the header we send it. A
// carrier configured in its own dashboard (Bosta) gets a header the merchant
// pastes there, so the name has to be neutral; the old name is still accepted
// so a registration made before this change keeps working.
const SECRET_HEADERS = ['x-zeno-token', 'x-shipblu-token'];
const SECRET_HEADER = SECRET_HEADERS[0];
const ADAPTERS = { shipblu, bosta };

function adapterFor(carrier) {
  const adapter = ADAPTERS[carrier];
  if (!adapter) throw new Error('Unknown carrier');
  return adapter;
}

function nowIso() {
  return new Date().toISOString();
}

/** Our own secret for the shared header. Never shown after it is saved. */
function newSecret() {
  return nodeCrypto.randomBytes(32).toString('base64url');
}

function endpointFor(tenantId, carrier, baseUrl) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  return `${base}/webhooks/carriers/${carrier}/${tenantId}`;
}

function getWebhook(tenantId, carrier) {
  return db.get('SELECT * FROM carrier_webhooks WHERE tenant_id = ? AND carrier = ?', [tenantId, carrier]) || null;
}

function webhookState(tenantId, carrier) {
  const row = getWebhook(tenantId, carrier);
  if (!row) return { carrier, status: 'not_registered', endpoint_url: null, remote_id: null, subscribed_to: [], last_event_at: null, last_error: null };
  // A registration pointing at a host this deployment no longer serves is
  // stale, whatever the carrier still thinks of it.
  let status = row.status;
  try {
    const config = require('../../config');
    const registered = new URL(row.endpoint_url);
    const current = new URL(config.publicBaseUrl);
    if (registered.host !== current.host) status = 'stale';
  } catch (_) {
    status = row.status;
  }
  return {
    carrier,
    status,
    endpoint_url: row.endpoint_url,
    remote_id: row.remote_id,
    subscribed_to: row.subscribed_to ? JSON.parse(row.subscribed_to) : [],
    last_event_at: row.last_event_at,
    last_error: row.last_error,
    has_secret: !!row.secret_cipher
  };
}

/**
 * Register (or re-register) this tenant's endpoint at the carrier.
 *
 * The secret header value is generated here and stored encrypted. It is not
 * returned to the caller, so it cannot leak into a page, a log or a message.
 */
async function register({ tenantId, carrier, baseUrl, actor, req }) {
  const adapter = adapterFor(carrier);
  if (!adapter.registerWebhook) throw new Error('This carrier does not document webhooks');
  const connection = db.get('SELECT * FROM carrier_connections WHERE tenant_id = ? AND carrier = ?', [tenantId, carrier]);
  if (!connection || !connection.api_key_cipher) throw new Error('No API key is stored for this carrier');
  const apiKey = crypto.decrypt(connection.api_key_cipher);
  const existing = getWebhook(tenantId, carrier);
  const secret = existing ? crypto.decrypt(existing.secret_cipher) : newSecret();
  const endpoint = endpointFor(tenantId, carrier, baseUrl);
  const headers = { 'X-ShipBlu-Token': secret };

  const result = await adapter.registerWebhook({
    apiKey,
    environment: connection.environment,
    endpoint,
    headers,
    remoteId: existing ? existing.remote_id : null
  });

  const at = nowIso();
  const ok = result.status >= 200 && result.status < 300;
  const remoteId = ok && result.json ? String(result.json.id || (result.json.data && result.json.data.id) || (existing ? existing.remote_id : '') || '') : (existing ? existing.remote_id : null);

  if (existing) {
    db.run(
      `UPDATE carrier_webhooks SET endpoint_url = ?, secret_cipher = ?, remote_id = ?, subscribed_to = ?, status = ?, last_error = ?, updated_at = ? WHERE id = ?`,
      [endpoint, crypto.encrypt(secret), remoteId, JSON.stringify(adapter.WEBHOOK_EVENTS || []), ok ? 'active' : 'failing', ok ? null : (result.error || `HTTP ${result.status}`), at, existing.id]
    );
  } else {
    db.run(
      `INSERT INTO carrier_webhooks (id, tenant_id, carrier, endpoint_url, secret_cipher, remote_id, subscribed_to, status, last_error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [security.randomId('cwh'), tenantId, carrier, endpoint, crypto.encrypt(secret), remoteId, JSON.stringify(adapter.WEBHOOK_EVENTS || []), ok ? 'active' : 'failing', ok ? null : (result.error || `HTTP ${result.status}`), at, at]
    );
  }

  if (audit && audit.record) {
    audit.record({ tenantId, actor, action: 'carrier.webhook.register', meta: { carrier, status: result.status } });
  }

  return { ok, status: result.status, raw: result.raw, error: ok ? null : (result.error || `HTTP ${result.status}`), endpoint, state: webhookState(tenantId, carrier) };
}

/** Ask the carrier to push one test event at us. This is the carrier's own
 *  send path, so a 2xx here means the endpoint really received it. */
async function sendTestEvent({ tenantId, carrier }) {
  const adapter = adapterFor(carrier);
  if (!adapter.testWebhook) throw new Error('This carrier does not document a test event');
  const row = getWebhook(tenantId, carrier);
  if (!row || !row.remote_id) throw new Error('No webhook is registered with this carrier');
  const connection = db.get('SELECT * FROM carrier_connections WHERE tenant_id = ? AND carrier = ?', [tenantId, carrier]);
  const apiKey = crypto.decrypt(connection.api_key_cipher);
  const result = await adapter.testWebhook({ apiKey, environment: connection.environment, remoteId: row.remote_id });
  return { ok: result.status >= 200 && result.status < 300, status: result.status, json: result.json, raw: result.raw, error: result.error };
}

/** Constant-time comparison, so a wrong secret cannot be found by timing. */
function secretMatches(expected, provided) {
  const a = Buffer.from(String(expected || ''));
  const b = Buffer.from(String(provided || ''));
  if (a.length === 0 || a.length !== b.length) return false;
  return nodeCrypto.timingSafeEqual(a, b);
}

function dedupeKeyFor({ carrier, trackingNumber, statusRaw, occurredAt }) {
  return nodeCrypto
    .createHash('sha256')
    .update([carrier, trackingNumber || '', statusRaw || '', occurredAt || ''].join('|'))
    .digest('hex');
}

function findShipment({ tenantId, carrier, trackingNumber, merchantOrderReference }) {
  if (trackingNumber) {
    const byTracking = db.get(
      'SELECT * FROM shipments WHERE tenant_id = ? AND tracking_number = ? ORDER BY created_at DESC LIMIT 1',
      [tenantId, String(trackingNumber)]
    );
    if (byTracking) return byTracking;
  }
  if (merchantOrderReference) {
    const order = db.get('SELECT * FROM orders WHERE tenant_id = ? AND number = ?', [tenantId, String(merchantOrderReference)]);
    if (order) {
      return db.get('SELECT * FROM shipments WHERE tenant_id = ? AND order_id = ? ORDER BY created_at DESC LIMIT 1', [tenantId, order.id]) || null;
    }
  }
  return null;
}

/**
 * Store one event and derive the shipment's current state from the history.
 *
 * Returns { stored, duplicate, shipmentId, status, movedBack } so the caller can
 * answer the carrier and a test can prove the behaviour.
 */
function recordEvent({ tenantId, carrier, payload, source = 'webhook', raw = null }) {
  const adapter = adapterFor(carrier);
  const at = nowIso();
  // Each carrier speaks its own dialect. An adapter that documents a parseWebhook
  // translates its own payload; the rest keep ShipBlu's shape.
  const parsed = adapter.parseWebhook ? adapter.parseWebhook(payload) : null;
  const trackingNumber = parsed ? parsed.trackingNumber : (payload && payload.tracking_number ? String(payload.tracking_number) : null);
  const statusRaw = parsed ? String(parsed.statusRaw || '').toLowerCase() : String((payload && payload.status) || '').toLowerCase();
  const occurredAt = (parsed && parsed.occurredAt) || normalizeTimestamp(payload && payload.timestamp) || at;
  const mapped = parsed ? parsed.status : (adapter.mapStatus ? adapter.mapStatus(statusRaw) : 'pending');
  const dedupeKey = dedupeKeyFor({ carrier, trackingNumber, statusRaw, occurredAt });
  const shipment = findShipment({
    tenantId,
    carrier,
    trackingNumber,
    merchantOrderReference: parsed ? parsed.merchantOrderReference : payload && payload.merchant_order_reference
  });

  const existing = db.get('SELECT id FROM shipment_events WHERE tenant_id = ? AND carrier = ? AND dedupe_key = ?', [tenantId, carrier, dedupeKey]);
  let stored = false;
  let eventId = existing ? existing.id : null;
  if (!existing) {
    eventId = security.randomId('she');
    db.run(
      `INSERT INTO shipment_events (id, tenant_id, shipment_id, carrier, tracking_number, status_raw, status, message, occurred_at, received_at, source, dedupe_key, raw_payload)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        eventId,
        tenantId,
        shipment ? shipment.id : null,
        carrier,
        trackingNumber,
        statusRaw,
        mapped,
        (parsed ? parsed.message : payload && payload.message) ? String(parsed ? parsed.message : payload.message).slice(0, 500) : null,
        occurredAt,
        at,
        source,
        dedupeKey,
        raw ? String(raw).slice(0, 8000) : JSON.stringify(payload || {}).slice(0, 8000)
      ]
    );
    stored = true;
  }

  if (getWebhook(tenantId, carrier)) {
    db.run('UPDATE carrier_webhooks SET last_event_at = ?, updated_at = ? WHERE tenant_id = ? AND carrier = ?', [at, at, tenantId, carrier]);
  }

  let movedBack = false;
  if (shipment) {
    // The newest event by when it happened wins. An event older than the
    // current state is kept in the history but never applied.
    const newest = db.get(
      'SELECT * FROM shipment_events WHERE tenant_id = ? AND shipment_id = ? ORDER BY occurred_at DESC, received_at DESC LIMIT 1',
      [tenantId, shipment.id]
    );
    const currentAt = shipment.status_at || null;
    if (newest && (!currentAt || newest.occurred_at >= currentAt)) {
      db.run(
        'UPDATE shipments SET status = ?, status_at = ?, status_source = ?, last_synced_at = ?, updated_at = ? WHERE id = ?',
        [newest.status, newest.occurred_at, newest.source, at, at, shipment.id]
      );
    } else {
      movedBack = true;
    }
  }

  return {
    stored,
    duplicate: !stored,
    eventId,
    shipmentId: shipment ? shipment.id : null,
    matched: !!shipment,
    status: mapped,
    occurredAt,
    movedBack
  };
}

/** Accept a carrier's POST: check the tenant's secret header, then record. */
function receive({ tenantId, carrier, headers, body, raw }) {
  const row = getWebhook(tenantId, carrier);
  if (!row || !row.secret_cipher) return { accepted: false, httpStatus: 404, reason: 'No webhook is registered for this account' };
  const provided = headers ? (headers[SECRET_HEADERS[0]] || headers[SECRET_HEADERS[1]]) : null;
  if (!secretMatches(crypto.decrypt(row.secret_cipher), provided)) {
    return { accepted: false, httpStatus: 401, reason: 'Missing or wrong webhook token' };
  }
  const adapter = adapterFor(carrier);
  const hasState = body && (body.status !== undefined || (adapter.parseWebhook && body.state !== undefined));
  if (!hasState) return { accepted: false, httpStatus: 400, reason: 'No status in the payload' };
  const result = recordEvent({ tenantId, carrier, payload: body, source: 'webhook', raw });
  // The first event is the proof that the merchant really set the address and
  // the header at the carrier, so the row stops saying "waiting for setup".
  if (row.status === 'awaiting_setup') {
    db.run("UPDATE carrier_webhooks SET status = 'active', updated_at = ? WHERE id = ?", [nowIso(), row.id]);
  }
  // httpStatus is the code we answer the carrier; status is the shipment's
  // derived state. They are different things and must not share a key.
  return { accepted: true, httpStatus: 200, ...result };
}

function history(tenantId, shipmentId, limit = 50) {
  return db.all(
    'SELECT * FROM shipment_events WHERE tenant_id = ? AND shipment_id = ? ORDER BY occurred_at DESC, received_at DESC LIMIT ?',
    [tenantId, shipmentId, limit]
  );
}

function normalizeTimestamp(value) {
  if (!value) return null;
  const text = String(value).trim();
  // "2026-12-14 13:45:10.512371+00:00" — SQLite has no timezone parser, so make
  // it an ISO instant ourselves.
  const match = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?\s*([+-]\d{2}:?\d{2}|Z)?$/);
  if (!match) {
    const parsed = new Date(text);
    return isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  const offset = match[4] && match[4] !== 'Z' ? match[4].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2') : 'Z';
  const iso = `${match[1]}T${match[2]}${match[3] || ''}${offset === 'Z' ? 'Z' : offset}`;
  const parsed = new Date(iso);
  return isNaN(parsed.getTime()) ? null : parsed.toISOString();
}


/**
 * The webhook for a carrier that has no API to register one (Bosta: its
 * dashboard holds the address and a custom header).
 *
 * The secret is generated here, stored encrypted, and returned once, to the
 * caller, so the merchant can paste it into the carrier's dashboard. It is not
 * stored anywhere in clear text and there is no way to read it back: losing it
 * means rotating it, which is the button next to it.
 */
function prepareManual({ tenantId, carrier, baseUrl }) {
  const adapter = adapterFor(carrier);
  if (adapter.registerWebhook) {
    throw new Error('This carrier registers its webhook through its own API — use the register button');
  }
  const connection = db.get('SELECT * FROM carrier_connections WHERE tenant_id = ? AND carrier = ?', [tenantId, carrier]);
  if (!connection || !connection.api_key_cipher) throw new Error('No API key is stored for this carrier');
  const existing = getWebhook(tenantId, carrier);
  const secret = newSecret();
  const endpoint = endpointFor(tenantId, carrier, baseUrl);
  const at = nowIso();
  if (existing) {
    db.run(
      `UPDATE carrier_webhooks SET endpoint_url = ?, secret_cipher = ?, remote_id = NULL, subscribed_to = ?, status = 'awaiting_setup', last_error = NULL, updated_at = ? WHERE id = ?`,
      [endpoint, crypto.encrypt(secret), JSON.stringify(adapter.WEBHOOK_EVENTS || []), at, existing.id]
    );
  } else {
    db.run(
      `INSERT INTO carrier_webhooks (id, tenant_id, carrier, endpoint_url, secret_cipher, remote_id, subscribed_to, status, last_error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, 'awaiting_setup', NULL, ?, ?)`,
      [security.randomId('cwh'), tenantId, carrier, endpoint, crypto.encrypt(secret), JSON.stringify(adapter.WEBHOOK_EVENTS || []), at, at]
    );
  }
  if (audit && audit.record) {
    audit.record({ tenantId, action: 'carrier.webhook.prepared', meta: { carrier, rotated: !!existing } });
  }
  return { endpoint, secret, headerName: SECRET_HEADERS[0], rotated: !!existing };
}

module.exports = {
  SECRET_HEADER,
  SECRET_HEADERS,
  prepareManual,
  register,
  sendTestEvent,
  receive,
  recordEvent,
  history,
  webhookState,
  endpointFor,
  normalizeTimestamp,
  newSecret
};
