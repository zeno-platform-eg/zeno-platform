'use strict';
/**
 * Shipping zones and shipments.
 *
 * The zone fee is the merchant's rule and is resolved by the shopper's city, so
 * the checkout price comes from a table instead of a number typed per order.
 * A shipment is a parcel with the carrier's own waybill and tracking number;
 * nothing here claims a carrier connection that has not been verified.
 */
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const audit = require('../core/audit');

const SHIPMENT_STATUSES = ['pending', 'out_for_delivery', 'delivered', 'refused', 'postponed'];

function listZones(tenantId) {
  return db.all('SELECT * FROM shipping_zones WHERE tenant_id = ? ORDER BY sort_order, name', [tenantId]);
}

function cityList(raw) {
  return String(raw || '')
    .split(/[,،\n]/)
    .map((city) => city.trim())
    .filter(Boolean)
    .slice(0, 200);
}

function saveZone({ tenantId, zoneId = null, data, actor, req }) {
  const name = validate.text(data.name, { min: 2, max: 80 });
  if (!name) throw new Error('اسم المنطقة مطلوب — Zone name is required');
  const cities = cityList(data.cities);
  const fee = Math.max(0, Math.round(Number(data.fee) || 0));
  const freeOver = data.free_over === '' || data.free_over === undefined || data.free_over === null
    ? null
    : Math.max(0, Math.round(Number(data.free_over) || 0));
  const etaMin = data.eta_days_min === '' || data.eta_days_min === undefined ? null : Math.max(0, Math.round(Number(data.eta_days_min) || 0));
  const etaMax = data.eta_days_max === '' || data.eta_days_max === undefined ? null : Math.max(0, Math.round(Number(data.eta_days_max) || 0));
  const int = (value) => Math.max(0, Math.round(Number(value) || 0));
  const codFee = int(data.cod_fee);
  const remoteFee = int(data.remote_fee);
  const isRemote = data.is_remote ? 1 : 0;
  const baseWeight = data.base_weight_g === '' || data.base_weight_g === undefined ? 1000 : int(data.base_weight_g);
  const feePerKg = int(data.fee_per_kg);
  const freeItems = int(data.free_items);
  const extraItemFee = int(data.extra_item_fee);
  const whoPays = String(data.who_pays || 'customer') === 'merchant' ? 'merchant' : 'customer';
  const governorate = validate.text(data.governorate, { max: 80 });
  const carrierCode = validate.text(data.carrier_code, { max: 40 });
  const carrierZoneId = validate.text(data.carrier_zone_id, { max: 80 });
  const now = new Date().toISOString();
  const payload = [name, cities.join('، '), fee, freeOver, etaMin, etaMax, data.is_active === undefined || data.is_active ? 1 : 0, now];
  if (zoneId) {
    const existing = db.get('SELECT * FROM shipping_zones WHERE id = ? AND tenant_id = ?', [zoneId, tenantId]);
    if (!existing) throw new Error('Zone not found');
    db.run(
      `UPDATE shipping_zones SET name = ?, cities = ?, fee = ?, free_over = ?, eta_days_min = ?, eta_days_max = ?, is_active = ?, updated_at = ?,
         cod_fee = ?, remote_fee = ?, is_remote = ?, base_weight_g = ?, fee_per_kg = ?, free_items = ?, extra_item_fee = ?, who_pays = ?,
         governorate = ?, carrier_code = ?, carrier_zone_id = ?
       WHERE id = ? AND tenant_id = ?`,
      [...payload, codFee, remoteFee, isRemote, baseWeight, feePerKg, freeItems, extraItemFee, whoPays, governorate, carrierCode, carrierZoneId, zoneId, tenantId]
    );
    audit.log(req, { action: 'shipping.zone_updated', entityType: 'shipping_zone', entityId: zoneId, tenantId });
    return db.get('SELECT * FROM shipping_zones WHERE id = ?', [zoneId]);
  }
  const id = security.randomId('zon');
  db.run(
    `INSERT INTO shipping_zones (name, cities, fee, free_over, eta_days_min, eta_days_max, is_active, updated_at, id, tenant_id, created_at,
       cod_fee, remote_fee, is_remote, base_weight_g, fee_per_kg, free_items, extra_item_fee, who_pays, governorate, carrier_code, carrier_zone_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [...payload, id, tenantId, now, codFee, remoteFee, isRemote, baseWeight, feePerKg, freeItems, extraItemFee, whoPays, governorate, carrierCode, carrierZoneId]
  );
  audit.log(req, { action: 'shipping.zone_created', entityType: 'shipping_zone', entityId: id, tenantId });
  return db.get('SELECT * FROM shipping_zones WHERE id = ?', [id]);
}

function deleteZone({ tenantId, zoneId, req }) {
  const existing = db.get('SELECT * FROM shipping_zones WHERE id = ? AND tenant_id = ?', [zoneId, tenantId]);
  if (!existing) throw new Error('Zone not found');
  db.run('DELETE FROM shipping_zones WHERE id = ? AND tenant_id = ?', [zoneId, tenantId]);
  audit.log(req, { action: 'shipping.zone_deleted', entityType: 'shipping_zone', entityId: zoneId, tenantId });
}

/** The fee and the free-shipping threshold that apply to a city. */
function feeFor(tenantId, city) {
  const zones = listZones(tenantId).filter((zone) => zone.is_active);
  const wanted = String(city || '').trim();
  const hit = zones.find((zone) =>
    String(zone.cities || '')
      .split(/[،,]/)
      .map((c) => c.trim())
      .filter(Boolean)
      .some((c) => c === wanted)
  );
  if (!hit) return null;
  return { zoneId: hit.id, zone: hit.name, fee: Number(hit.fee), freeOver: hit.free_over === null ? null : Number(hit.free_over) };
}


/**
 * The shipping price a shopper is shown before confirming.
 *
 * Every number comes from the merchant's own zone rule: a base fee, a weight
 * allowance with a price per extra kilo (a started kilo counts as a kilo), a number of items included with a fee
 * per extra item, a remote-area fee, and a COD fee that only applies when the
 * order is paid on delivery. `who_pays` decides whether the shopper sees that
 * total or whether the merchant absorbs it.
 *
 * Nothing here invents a fee: a zone with no rule charges nothing.
 */
function quote({ tenantId, city, subtotal = 0, itemCount = 0, weightGrams = 0, paymentMethod = 'cod', freeOverFallback = null, defaultFee = 0 }) {
  const zones = listZones(tenantId).filter((zone) => zone.is_active);
  let zone = null;
  if (zones.length) {
    const wanted = String(city || '').trim();
    zone = zones.find((entry) =>
      String(entry.cities || '')
        .split(/[،,]/)
        .map((value) => value.trim())
        .filter(Boolean)
        .some((value) => value === wanted)
    ) || null;
    if (!zone) return { ok: false, reason: 'no_zone', message: 'مفيش توصيل للمنطقة دي لسه. اختار مدينة تانية أو كلّم المتجر.' };
  }

  const base = zone ? Number(zone.fee) || 0 : Number(defaultFee) || 0;
  const freeOver = zone ? (zone.free_over === null ? null : Number(zone.free_over)) : freeOverFallback;
  const baseWeight = zone ? Number(zone.base_weight_g) || 0 : 0;
  const perKg = zone ? Number(zone.fee_per_kg) || 0 : 0;
  const freeItems = zone ? Number(zone.free_items) || 0 : 0;
  const extraItemFee = zone ? Number(zone.extra_item_fee) || 0 : 0;
  const remoteFee = zone && zone.is_remote ? Number(zone.remote_fee) || 0 : 0;
  const codFee = zone && paymentMethod === 'cod' ? Number(zone.cod_fee) || 0 : 0;

  const extraGrams = Math.max(0, Math.round(weightGrams) - baseWeight);
  const weightFee = Math.ceil(extraGrams / 1000) * perKg;
  const extraItems = Math.max(0, Math.round(itemCount) - freeItems);
  const itemFee = extraItems * extraItemFee;
  const deliverySubtotal = base + weightFee + itemFee + remoteFee;
  const freeShipping = freeOver !== null && subtotal >= freeOver;
  const delivery = freeShipping ? 0 : deliverySubtotal;
  const whoPays = zone ? zone.who_pays || 'customer' : 'customer';
  const charged = whoPays === 'merchant' ? 0 : delivery + codFee;
  const merchantAbsorbs = whoPays === 'merchant' ? delivery + codFee : 0;

  return {
    ok: true,
    zoneId: zone ? zone.id : null,
    zoneName: zone ? zone.name : null,
    governorate: zone ? zone.governorate || null : null,
    base,
    weightFee,
    itemFee,
    remoteFee,
    codFee,
    delivery,
    freeShipping,
    freeOver,
    charged,
    merchantAbsorbs,
    whoPays,
    etaDaysMin: zone ? zone.eta_days_min : null,
    etaDaysMax: zone ? zone.eta_days_max : null,
    breakdown: [
      { key: 'base', amount: base },
      { key: 'weight', amount: weightFee },
      { key: 'items', amount: itemFee },
      { key: 'remote', amount: remoteFee },
      { key: 'cod', amount: codFee },
      { key: 'free', amount: freeShipping ? -deliverySubtotal : 0 }
    ].filter((line) => line.amount !== 0)
  };
}

/** Store the carrier's own coverage list so a merchant maps to real zones. */
function replaceCoverage({ tenantId, carrier, rows }) {
  const now = new Date().toISOString();
  db.tx(() => {
    db.run('DELETE FROM carrier_coverage WHERE tenant_id = ? AND carrier = ?', [tenantId, carrier]);
    for (const row of rows) {
      db.run(
        `INSERT OR REPLACE INTO carrier_coverage (id, tenant_id, carrier, governorate_id, governorate, city_id, city, zone_id, zone_name, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          security.randomId('cov'),
          tenantId,
          carrier,
          row.governorate_id === undefined ? null : String(row.governorate_id),
          row.governorate || null,
          row.city_id === undefined ? null : String(row.city_id),
          row.city || null,
          row.zone_id === undefined ? null : String(row.zone_id),
          row.zone_name || null,
          now
        ]
      );
    }
  });
  audit.log(null, { action: 'shipping.coverage_imported', tenantId, meta: { carrier, rows: rows.length } });
  return rows.length;
}

function coverage(tenantId, carrier) {
  return db.all('SELECT * FROM carrier_coverage WHERE tenant_id = ? AND carrier = ? ORDER BY governorate, city, zone_name', [tenantId, carrier]);
}

function listShipments(tenantId) {
  return db.all(
    `SELECT s.*, o.number AS order_number, o.customer_name, o.total AS order_total
       FROM shipments s JOIN orders o ON o.id = s.order_id
      WHERE s.tenant_id = ? ORDER BY s.created_at DESC LIMIT 200`,
    [tenantId]
  );
}

function orderShipments(tenantId, orderId) {
  return db.all('SELECT * FROM shipments WHERE tenant_id = ? AND order_id = ? ORDER BY created_at DESC', [tenantId, orderId]);
}

/**
 * Creates the parcel for an order.
 *
 * The order is the single source of truth for where the sale stands: creating a
 * shipment moves a prepared order to "shipped" through the same lifecycle the
 * order screen uses, so there is never a parcel in transit on an order that
 * still says "preparing".
 */
function createShipment({ tenantId, orderId, data, req }) {
  const store = require('./store');
  const order = db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', [orderId, tenantId]);
  if (!order) throw new Error('Order not found');
  if (order.status === 'cancelled') throw new Error('الطلب ملغي — مش ممكن يتعمل له شحنة');
  if (order.status === 'delivered') throw new Error('الطلب اتسلّم خلاص');
  if (order.status === 'new' || order.status === 'confirmed') {
    throw new Error('جهّز الطلب الأول (قيد التحضير) وبعدين اعمل الشحنة');
  }
  const open = db.get(
    "SELECT id FROM shipments WHERE order_id = ? AND status IN ('pending', 'out_for_delivery')",
    [orderId]
  );
  if (open) throw new Error('فيه شحنة مفتوحة للطلب ده بالفعل');
  const id = security.randomId('shp');
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO shipments (id, tenant_id, order_id, carrier_name, tracking_number, waybill_url, status, cost, cod_amount, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
    [
      id,
      tenantId,
      orderId,
      validate.text(data.carrier_name, { max: 80 }),
      validate.text(data.tracking_number, { max: 80 }),
      validate.text(data.waybill_url, { max: 400 }),
      Math.max(0, Math.round(Number(data.cost) || 0)),
      Math.max(0, Math.round(Number(data.cod_amount ?? order.total) || 0)),
      validate.text(data.notes, { max: 400 }),
      now,
      now
    ]
  );
  if (order.status === 'preparing') {
    store.setOrderStatus({ tenantId, orderId, status: 'shipped', note: 'اتعملت شحنة', req });
  }
  // The lifecycle opens here, and the tariff that priced this shipment is
  // copied onto it: a later change to the merchant's zone never reprices it.
  const lifecycle = require('./shipLifecycle');
  lifecycle.open({ tenantId, shipmentId: id, status: 'new', req, reason: 'إنشاء الشحنة' });
  lifecycle.snapshotTariff({
    tenantId,
    shipmentId: id,
    tariff: {
      carrier_cost: Math.max(0, Math.round(Number(data.cost) || 0)),
      cod: Math.max(0, Math.round(Number(data.cod_amount ?? order.total) || 0)),
      zone: data.zone_name || null,
      source: 'shipment_creation'
    }
  });
  audit.log(req, { action: 'shipping.shipment_created', entityType: 'shipment', entityId: id, tenantId });
  return db.get('SELECT * FROM shipments WHERE id = ?', [id]);
}

/**
 * Moves a shipment. Delivered and refused are not shipment-only states: they
 * move the order through its own lifecycle, so the order screen and the
 * shipment screen can never tell two different stories.
 */
function shipmentById(tenantId, shipmentId) {
  return db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
}

function orderById(tenantId, orderId) {
  const order = db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', [orderId, tenantId]);
  if (!order) return null;
  order.items = db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY rowid', [orderId]);
  return order;
}

function orderByNumber(tenantId, number) {
  const value = String(number || '').trim();
  if (!value) return null;
  const order = db.get('SELECT * FROM orders WHERE tenant_id = ? AND upper(number) = upper(?)', [tenantId, value]);
  if (!order) return null;
  order.items = db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY rowid', [order.id]);
  return order;
}

function setShipmentStatus({ tenantId, shipmentId, status, note, req }) {
  const store = require('./store');
  if (!SHIPMENT_STATUSES.includes(status)) throw new Error('Invalid shipment status');
  const shipment = db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
  if (!shipment) throw new Error('Shipment not found');
  const order = db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', [shipment.order_id, tenantId]);
  if (!order) throw new Error('Order not found');
  if (order.status === 'cancelled') throw new Error('الطلب ملغي — الشحنة مقفولة');
  if (shipment.status === status) throw new Error('الشحنة في الحالة دي بالفعل');

  if (status === 'delivered') {
    if (order.status !== 'shipped') throw new Error('الطلب لازم يكون مشحون قبل التسليم');
    store.setOrderStatus({ tenantId, orderId: order.id, status: 'delivered', note: note || 'تم التسليم', req });
  }
  if (status === 'refused') {
    if (order.status !== 'shipped') throw new Error('الرفض بيتسجل على طلب مشحون بس');
    store.setOrderStatus({ tenantId, orderId: order.id, status: 'cancelled', note: note || 'العميل رفض الشحنة — رجوع مخزون', req });
  }
  db.run('UPDATE shipments SET status = ?, notes = coalesce(?, notes), updated_at = ? WHERE id = ?', [
    status,
    validate.text(note, { max: 400 }),
    new Date().toISOString(),
    shipmentId
  ]);
  require('./shipLifecycle').record({
    tenantId,
    shipmentId,
    to: status,
    from: shipment.lifecycle_status || null,
    reason: note || null,
    source: 'ship_screen',
    req
  });
  audit.log(req, { action: 'shipping.shipment_status', entityType: 'shipment', entityId: shipmentId, tenantId, meta: { from: shipment.status, to: status } });
  return db.get('SELECT * FROM shipments WHERE id = ?', [shipmentId]);
}

module.exports = {
  quote,
  replaceCoverage,
  coverage,
  shipmentById,
  orderById,
  orderByNumber,
  SHIPMENT_STATUSES,
  listZones,
  saveZone,
  deleteZone,
  feeFor,
  listShipments,
  orderShipments,
  createShipment,
  setShipmentStatus
};
