'use strict';
/**
 * The carrier registry and the connection lifecycle.
 *
 * The rule this file enforces: a carrier is "connected" only after a real call
 * to its own API succeeded with the key the merchant saved. Saving a key, or
 * having a row in the table, is not a connection. Every call is logged with its
 * status code and raw body, so a merchant or the Founder can see exactly what
 * the carrier answered.
 */
const db = require('../../db');
const security = require('../../core/security');
const audit = require('../../core/audit');
const fs = require('node:fs');
const nodePath = require('node:path');
const crypto = require('./crypto');
const shipblu = require('./shipblu');
const bosta = require('./bosta');

const ADAPTERS = { shipblu, bosta };

function adapterFor(code) {
  const adapter = ADAPTERS[code];
  if (!adapter) throw new Error('Unknown carrier');
  return adapter;
}

/**
 * The environment a carrier really runs in.
 *
 * Production is the default, because a merchant connects his own live account:
 * a sandbox is the exception a developer chooses on purpose, never something he
 * falls into. The adapter's own list is the only source of what exists, so a
 * carrier that documents one environment cannot be told it has two, and an
 * environment the carrier does not document falls back to its default instead of
 * being stored and later used to pick a host.
 */
function environmentFor(adapter, requested) {
  const documented = adapter.environments || [];
  if (!documented.length) return 'production';
  if (requested && documented.includes(String(requested))) return String(requested);
  return documented.includes('production') ? 'production' : documented[0];
}

function listConnections(tenantId) {
  const rows = db.all('SELECT * FROM carrier_connections WHERE tenant_id = ? ORDER BY carrier', [tenantId]);
  return Object.values(ADAPTERS).map((adapter) => {
    const row = rows.find((entry) => entry.carrier === adapter.CARRIER) || null;
    return {
      carrier: adapter.CARRIER,
      name: adapter.name,
      name_ar: adapter.nameAr,
      environments: adapter.environments,
      address_kind: adapter.addressKind || null,
      webhook_setup: adapter.webhookSetup || 'api',
      // A carrier that documents no sandbox must never be labelled staging:
      // the label comes from the adapter's own environment list first, then the
      // stored row, so a row written before the fix cannot mislabel it.
      environment: environmentFor(adapter, row ? row.environment : null),
      status: row ? row.status : 'not_connected',
      key_hint: row ? crypto.mask(row.api_key_cipher) : null,
      has_key: !!(row && row.api_key_cipher),
      zone_id: row ? row.zone_id : null,
      package_size: row ? (row.package_size || 1) : 1,
      last_tested_at: row ? row.last_tested_at : null,
      last_error: row ? row.last_error : null,
      connected_at: row ? row.connected_at : null
    };
  });
}

function connectionRow(tenantId, carrier) {
  return db.get('SELECT * FROM carrier_connections WHERE tenant_id = ? AND carrier = ?', [tenantId, carrier]);
}

function logCall({ tenantId, carrier, method, endpoint, status, requestBody, responseBody, error }) {
  db.run(
    `INSERT INTO carrier_logs (id, tenant_id, carrier, method, endpoint, status_code, request_body, response_body, error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      security.randomId('clg'),
      tenantId,
      carrier,
      method,
      endpoint,
      status || null,
      requestBody ? JSON.stringify(requestBody).slice(0, 8000) : null,
      responseBody ? String(responseBody).slice(0, 8000) : null,
      error || null,
      new Date().toISOString()
    ]
  );
}

function recentLogs(tenantId, carrier = null, limit = 20) {
  return carrier
    ? db.all('SELECT * FROM carrier_logs WHERE tenant_id = ? AND carrier = ? ORDER BY created_at DESC LIMIT ?', [tenantId, carrier, limit])
    : db.all('SELECT * FROM carrier_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?', [tenantId, limit]);
}

/** Save the key and the mapping. A new key, or a new environment, drops the
 *  connection back to not_connected: what the last call proved was that key on
 *  that host, and a staging key against production is exactly the failure the
 *  badge must never hide. Changing only the district or the package size keeps
 *  the proof, so picking a district never disconnects a working carrier. */
function saveConnection({ tenantId, carrier, apiKey, environment, zoneId, packageSize, actor, req }) {
  const adapter = adapterFor(carrier);
  const env = environmentFor(adapter, environment);
  const existing = connectionRow(tenantId, carrier);
  const previousEnvironment = existing ? environmentFor(adapter, existing.environment) : null;
  const environmentChanged = !!existing && previousEnvironment !== env;
  // A stored key is a new claim, and so is a new environment: the last real call
  // proved that key on that host. Editing only the district or the package size
  // keeps what the last call proved, so a merchant who picks his district does
  // not find his carrier disconnected afterwards.
  const newKey = Boolean(apiKey && String(apiKey).trim());
  const cipher = newKey ? crypto.encrypt(String(apiKey).trim()) : existing ? existing.api_key_cipher : null;
  if (!cipher) throw new Error('API key is required — مفتاح الربط مطلوب');
  const now = new Date().toISOString();
  // An omitted district is not an emptied one: a caller that does not carry the
  // mapping (a save from a card that has no district field, or the environment
  // switch that follows a test) leaves the stored one where it was, so the zone
  // the last real call proved is not lost by an edit that never mentioned it. An
  // explicit empty value still clears it.
  const zoneGiven = zoneId !== undefined && zoneId !== null;
  const zone = zoneGiven ? String(zoneId).trim() || null : existing ? existing.zone_id : null;
  const sizeGiven = packageSize !== undefined && packageSize !== null && String(packageSize).trim() !== '';
  const size = sizeGiven
    ? Math.max(1, Math.min(4, Math.round(Number(packageSize) || 1)))
    : existing
      ? Math.max(1, Math.min(4, Math.round(Number(existing.package_size) || 1)))
      : 1;
  if (existing) {
    if (newKey || environmentChanged) {
      db.run(
        `UPDATE carrier_connections SET environment = ?, api_key_cipher = ?, zone_id = ?, package_size = ?,
           status = 'not_connected', last_error = NULL,
           connected_at = CASE WHEN ? = 1 THEN NULL ELSE connected_at END, updated_at = ? WHERE id = ?`,
        [env, cipher, zone, size, environmentChanged ? 1 : 0, now, existing.id]
      );
    } else {
      db.run(
        'UPDATE carrier_connections SET environment = ?, zone_id = ?, package_size = ?, updated_at = ? WHERE id = ?',
        [env, zone, size, now, existing.id]
      );
    }
  } else {
    db.run(
      `INSERT INTO carrier_connections (id, tenant_id, carrier, environment, api_key_cipher, zone_id, package_size, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'not_connected', ?, ?)`,
      [security.randomId('ccn'), tenantId, carrier, env, cipher, zone, size, now, now]
    );
  }
  audit.log(req, { action: 'shipping.carrier_saved', entityType: 'carrier_connection', entityId: carrier, tenantId, meta: { environment: env, zone_id: zone, environment_changed: environmentChanged } });
  return {
    connections: listConnections(tenantId),
    environment: env,
    previous_environment: previousEnvironment,
    environment_changed: environmentChanged
  };
}

/** A real call with the merchant's own key. This is what flips the status. */
async function testConnection({ tenantId, carrier, actor, req }) {
  const adapter = adapterFor(carrier);
  const row = connectionRow(tenantId, carrier);
  if (!row || !row.api_key_cipher) {
    return { status: 'not_connected', ok: false, error: 'No key is saved for this carrier', log: null };
  }
  const apiKey = crypto.decrypt(row.api_key_cipher);
  if (!apiKey) {
    return { status: 'error', ok: false, error: 'The stored key could not be read', log: null };
  }
  const environment = environmentFor(adapter, row.environment);
  const result = await adapter.testConnection({ apiKey, environment });
  const now = new Date().toISOString();
  const ok = result.ok;
  db.run(
    `UPDATE carrier_connections SET status = ?, environment = ?, last_tested_at = ?, last_error = ?, connected_at = CASE WHEN ? = 'connected' THEN coalesce(connected_at, ?) ELSE connected_at END, updated_at = ?
      WHERE id = ?`,
    [ok ? 'connected' : 'error', environment, now, ok ? null : result.error || `HTTP ${result.status}`, ok ? 'connected' : 'error', now, now, row.id]
  );
  logCall({
    tenantId,
    carrier,
    // The call the adapter really made, not a label borrowed from another
    // carrier: the log is what a merchant reads to see what Bosta answered.
    method: result.method || 'GET',
    endpoint: result.endpoint || '/governorates/',
    status: result.status,
    responseBody: result.raw,
    error: result.error
  });
  audit.log(req, { action: 'shipping.carrier_tested', entityType: 'carrier_connection', entityId: carrier, tenantId, meta: { ok, status: result.status } });
  return {
    status: ok ? 'connected' : 'error',
    ok,
    http_status: result.status,
    governorates: result.governorates,
    cities: result.cities,
    error: result.error,
    raw: (result.raw || '').slice(0, 2000)
  };
}

/**
 * Create the parcel at the carrier for one order.
 * Refuses before calling when the carrier is not connected or the zone is not
 * mapped: an order sent with a guessed zone is a parcel that comes back.
 */
async function createShipment({ tenantId, carrier, orderId, req }) {
  const adapter = adapterFor(carrier);
  const row = connectionRow(tenantId, carrier);
  if (!row || row.status !== 'connected' || !row.api_key_cipher) {
    throw new Error('الشركة مش متصلة — the carrier is not connected');
  }
  if (!row.zone_id) {
    throw new Error('حدّد منطقة الشحن عند الشركة الأول — map the carrier zone first');
  }
  const order = db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', [orderId, tenantId]);
  if (!order) throw new Error('Order not found');
  const existing = db.get('SELECT * FROM shipments WHERE tenant_id = ? AND order_id = ? AND carrier_code = ?', [tenantId, orderId, carrier]);
  if (existing && existing.tracking_number) {
    throw new Error('الشحنة اتعملت بالفعل — this order already has a waybill');
  }
  const apiKey = crypto.decrypt(row.api_key_cipher);
  // A carrier whose address is a district needs the district id and the city
  // name, both of which come from the coverage the merchant imported: the
  // connection stores the district, and its governorate is the city Bosta wants.
  const address = {};
  if (adapter.addressKind === 'district') {
    const covered = row.zone_id
      ? db.get(
        'SELECT * FROM carrier_coverage WHERE tenant_id = ? AND carrier = ? AND zone_id = ? LIMIT 1',
        [tenantId, carrier, String(row.zone_id)]
      )
      : null;
    if (!covered) {
      throw new Error('اختار منطقة الشركة الأول — pick the carrier district first (read the coverage, then choose the district on the carrier card)');
    }
    // What the connection stores is a district id, so it goes out as the
    // district and never as the zone: a carrier's zone id is a different id, and
    // sending one wearing the other's name is a rejected address. The district
    // and the city are all their address requires; the zone goes with it only
    // when the coverage row carries the district's own zone.
    address.districtId = covered.zone_id;
    address.city = covered.governorate;
    if (covered.city_id && String(covered.city_id) !== String(covered.zone_id)) {
      address.zoneId = String(covered.city_id);
    }
  } else {
    address.zoneId = row.zone_id;
  }
  const result = await adapter.createDeliveryOrder({
    apiKey,
    environment: row.environment,
    order,
    ...address,
    packageSize: row.package_size
  });
  logCall({
    tenantId,
    carrier,
    method: 'POST',
    endpoint: result.endpoint || '/delivery-orders/',
    status: result.status,
    requestBody: result.requestBody,
    responseBody: result.raw,
    error: result.error
  });
  if (!result.ok) {
    throw new Error(`الشركة رفضت الشحنة — the carrier refused it: ${result.error || 'unknown'}`);
  }
  const now = new Date().toISOString();
  const shipmentId = existing ? existing.id : security.randomId('shp');
  const values = [
    carrier,
    result.trackingNumber,
    result.orderId,
    adapter.mapStatus ? adapter.mapStatus(result.status) : 'pending',
    adapter.name,
    now,
    now
  ];
  if (existing) {
    db.run(
      `UPDATE shipments SET carrier_code = ?, tracking_number = ?, carrier_order_id = ?, status = ?, carrier_name = ?, last_synced_at = ?, updated_at = ?
        WHERE id = ?`,
      [...values, existing.id]
    );
  } else {
    db.run(
      `INSERT INTO shipments (id, tenant_id, order_id, carrier_code, tracking_number, carrier_order_id, status, carrier_name, cod_amount, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [shipmentId, tenantId, orderId, carrier, result.trackingNumber, result.orderId, adapter.mapStatus ? adapter.mapStatus(result.status) : 'pending', adapter.name, order.payment_method === 'cod' ? order.total : 0, now, now, now]
    );
  }
  audit.log(req, {
    action: 'shipping.shipment_created',
    entityType: 'shipment',
    entityId: shipmentId,
    tenantId,
    meta: { carrier, tracking: result.trackingNumber }
  });
  return db.get('SELECT * FROM shipments WHERE id = ?', [shipmentId]);
}

/** Read the carrier's current state for a shipment and store what it says. */
async function syncShipment({ tenantId, shipmentId, req }) {
  const shipment = db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
  if (!shipment) throw new Error('Shipment not found');
  if (!shipment.carrier_code || !shipment.carrier_order_id) throw new Error('الشحنة دي مش مربوطة بشركة — this shipment is not carrier-linked');
  const row = connectionRow(tenantId, shipment.carrier_code);
  if (!row || !row.api_key_cipher) throw new Error('الشركة مش متصلة — the carrier is not connected');
  const adapter = adapterFor(shipment.carrier_code);
  const apiKey = crypto.decrypt(row.api_key_cipher);
  const result = await adapter.getOrder({
    apiKey,
    environment: row.environment,
    carrierOrderId: shipment.carrier_order_id,
    trackingNumber: shipment.tracking_number
  });
  logCall({
    tenantId,
    carrier: shipment.carrier_code,
    method: 'GET',
    endpoint: result.endpoint || `/delivery-orders/${shipment.carrier_order_id}/`,
    status: result.status,
    responseBody: result.raw,
    error: result.error
  });
  if (!result.ok) throw new Error(`تعذر قراءة حالة الشحنة — ${result.error}`);
  // An adapter that reads its carrier's own state reports it here; the rest
  // fall back to the body's status field.
  const remote = result.state !== undefined && result.state !== null
    ? result.state
    : ((result.json && (result.json.status || result.json.state)) || shipment.status);
  const mapped = adapter.mapStatus ? adapter.mapStatus(remote) : shipment.status;
  db.run('UPDATE shipments SET status = ?, last_synced_at = ?, updated_at = ? WHERE id = ?', [
    String(mapped),
    new Date().toISOString(),
    new Date().toISOString(),
    shipment.id
  ]);
  audit.log(req, { action: 'shipping.shipment_synced', entityType: 'shipment', entityId: shipment.id, tenantId, meta: { status: remote } });
  return { shipment: db.get('SELECT * FROM shipments WHERE id = ?', [shipment.id]), raw: result.raw.slice(0, 2000) };
}


/**
 * Pull the carrier's own label for a shipment and keep it beside the ZENO
 * waybill, which stays as the fallback when the carrier exposes no document.
 *
 * Nothing here claims a label exists: the carrier's answer decides. A 404 or an
 * HTML error page is reported as the carrier's own words, not turned into a
 * label.
 */
async function fetchLabel({ tenantId, shipmentId, req }) {
  const shipment = db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
  if (!shipment) throw new Error('Shipment not found');
  if (!shipment.carrier_code || !shipment.tracking_number) throw new Error('الشحنة مش مربوطة بشركة — this shipment has no carrier tracking number');
  const row = connectionRow(tenantId, shipment.carrier_code);
  if (!row || !row.api_key_cipher) throw new Error('الشركة مش متصلة — the carrier is not connected');
  const adapter = adapterFor(shipment.carrier_code);
  if (!adapter.downloadLabel) throw new Error('هذه الشركة لا تنشر بوليصة عبر الواجهة — this carrier documents no label endpoint');
  const apiKey = crypto.decrypt(row.api_key_cipher);
  const result = await adapter.downloadLabel({ apiKey, environment: row.environment, trackingNumber: shipment.tracking_number });
  logCall({
    tenantId,
    carrier: shipment.carrier_code,
    method: result.method || 'GET',
    endpoint: result.endpoint || `/orders/shipping-label/?tracking_numbers=${shipment.tracking_number}&type=pdf`,
    status: result.status,
    responseBody: result.ok ? `[${result.contentType}] ${result.bytes.length} bytes` : (result.preview || ''),
    error: result.error
  });
  if (!result.ok) return { ok: false, status: result.status, error: result.error, preview: result.preview || null };
  const looksLikePdf = result.contentType.includes('pdf') || result.bytes.slice(0, 4).toString() === '%PDF';
  if (!looksLikePdf) {
    return { ok: false, status: result.status, error: 'the carrier answered with something that is not a PDF', preview: result.bytes.toString('utf8').slice(0, 300) };
  }
  const dir = nodePath.join(__dirname, '..', '..', 'public', 'uploads', tenantId);
  fs.mkdirSync(dir, { recursive: true });
  const name = `label-${shipment.id}.pdf`;
  fs.writeFileSync(nodePath.join(dir, name), result.bytes);
  const url = `/assets/uploads/${tenantId}/${name}`;
  const at = new Date().toISOString();
  db.run('UPDATE shipments SET label_url = ?, label_fetched_at = ?, updated_at = ? WHERE id = ?', [url, at, at, shipment.id]);
  audit.log(req, { action: 'shipping.label_fetched', entityType: 'shipment', entityId: shipment.id, tenantId, meta: { carrier: shipment.carrier_code, bytes: result.bytes.length } });
  return { ok: true, url, bytes: result.bytes.length, contentType: result.contentType };
}


/**
 * Import the carrier's own coverage: every governorate, its cities, and each
 * city's zones. The rows land in carrier_coverage so a merchant's delivery zone
 * can point at a real carrier zone instead of a name typed by hand.
 *
 * Every call is logged with the carrier's answer. If the carrier fails partway
 * through, what arrived is kept and the error is reported; nothing is invented
 * to fill the gap.
 */
async function importCoverage({ tenantId, carrier, req, governorateId = null }) {
  const adapter = adapterFor(carrier);
  if (!adapter.listCoverage && !adapter.listGovernorates) throw new Error('This carrier documents no coverage list');
  const row = connectionRow(tenantId, carrier);
  if (!row || !row.api_key_cipher) throw new Error('الشركة مش متصلة — the carrier is not connected');
  const apiKey = crypto.decrypt(row.api_key_cipher);
  const environment = environmentFor(adapter, row.environment);

  // A carrier whose coverage is not a governorate tree brings its own reader:
  // Bosta has cities and districts, no governorate level at all.
  if (adapter.listCoverage) {
    const read = await adapter.listCoverage({ apiKey, environment });
    for (const entry of read.calls || []) {
      logCall({ tenantId, carrier, method: 'GET', endpoint: entry.endpoint, status: entry.status, responseBody: entry.raw, error: entry.error });
    }
    const stored = require('../shipping').replaceCoverage({ tenantId, carrier, rows: read.rows });
    audit.log(req, { action: 'carrier.coverage_imported', tenantId, meta: { carrier, rows: stored, governorates: read.cities, cityCalls: (read.calls || []).length - 1, zoneCalls: 0 } });
    return { ok: true, rows: stored, governorates: read.cities, cityCalls: (read.calls || []).length - 1, zoneCalls: 0 };
  }

  const governorates = await adapter.listGovernorates({ apiKey, environment });
  logCall({ tenantId, carrier, method: 'GET', endpoint: '/governorates/', status: governorates.status, responseBody: governorates.raw, error: governorates.error });
  if (!governorates.ok) throw new Error(`تعذر قراءة المحافظات — ${governorates.error}`);

  const rows = [];
  let cityCalls = 0;
  let zoneCalls = 0;
  const wanted = governorateId ? String(governorateId) : null;
  for (const governorate of adapter.rowsOf(governorates.json)) {
    // One governorate at a time when the merchant is mapping his zones; the
    // whole country only on an explicit full import.
    if (wanted && String(governorate.id) !== wanted) continue;
    const cities = await adapter.listCities({ apiKey, environment, governorateId: governorate.id });
    cityCalls += 1;
    logCall({ tenantId, carrier, method: 'GET', endpoint: `/governorates/${governorate.id}/cities/`, status: cities.status, responseBody: cities.raw, error: cities.error });
    if (!cities.ok) continue;
    for (const city of adapter.rowsOf(cities.json)) {
      const zones = await adapter.listZones({ apiKey, environment, cityId: city.id });
      zoneCalls += 1;
      logCall({ tenantId, carrier, method: 'GET', endpoint: `/cities/${city.id}/zones/`, status: zones.status, responseBody: zones.raw, error: zones.error });
      const zoneRows = zones.ok ? adapter.rowsOf(zones.json) : [];
      if (!zoneRows.length) {
        rows.push({
          governorate_id: governorate.id,
          governorate: governorate.name,
          city_id: city.id,
          city: city.name,
          zone_id: null,
          zone_name: null
        });
        continue;
      }
      for (const zone of zoneRows) {
        rows.push({
          governorate_id: governorate.id,
          governorate: governorate.name,
          city_id: city.id,
          city: city.name,
          zone_id: zone.id,
          zone_name: zone.name
        });
      }
    }
  }

  const shipping = require('../shipping');
  let stored;
  if (wanted) {
    // Replace only this governorate's rows, so importing one city area does not
    // wipe the rest of the country.
    const now = new Date().toISOString();
    db.run('DELETE FROM carrier_coverage WHERE tenant_id = ? AND carrier = ? AND governorate_id = ?', [tenantId, carrier, wanted]);
    for (const row of rows) {
      db.run(
        `INSERT INTO carrier_coverage (id, tenant_id, carrier, governorate_id, governorate, city_id, city, zone_id, zone_name, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [security.randomId('cov'), tenantId, carrier, String(row.governorate_id), row.governorate, String(row.city_id), row.city,
          row.zone_id === null ? null : String(row.zone_id), row.zone_name, now]
      );
    }
    stored = rows.length;
  } else {
    stored = shipping.replaceCoverage({ tenantId, carrier, rows });
  }
  audit.log(req, { action: 'carrier.coverage_imported', tenantId, meta: { carrier, rows: stored, governorates: adapter.rowsOf(governorates.json).length, cityCalls, zoneCalls } });
  return { ok: true, rows: stored, governorates: adapter.rowsOf(governorates.json).length, cityCalls, zoneCalls };
}

module.exports = {
  ADAPTERS,
  listConnections,
  saveConnection,
  testConnection,
  createShipment,
  syncShipment,
  fetchLabel,
  importCoverage,
  recentLogs,
  connectionRow
};
