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
        `INSERT INTO carrier_coverage (id, tenant_id, carrier, governorate_id, governorate, city_id, city, zone_id, zone_name, imported_at)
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
    `SELECT s.*, o.number AS order_number, o.customer_name, o.phone, o.city, o.area, o.total AS order_total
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
 * Everything one waybill prints.
 *
 * One record per parcel, assembled from the shipment, its order, its line and
 * the merchant it belongs to. The view never goes looking: what is not here is
 * not on the paper, and prints as an em dash instead of a guess.
 */
function waybillDoc(tenantId, shipmentId) {
  const shipment = db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
  if (!shipment) return null;
  const order = orderById(tenantId, shipment.order_id);
  const merchant = shipment.merchant_id
    ? db.get('SELECT * FROM ship_merchants WHERE id = ? AND tenant_id = ?', [shipment.merchant_id, tenantId])
    : null;
  const tariff = require('./shipLifecycle').tariffOf(shipment);
  return {
    shipment,
    order,
    items: order ? order.items : [],
    merchant,
    zone: (tariff && tariff.zone) || (order && order.city) || null
  };
}

/**
 * A whole run at once: the parcels a clerk picked, or every parcel currently
 * with one courier. An office prints a run, not a parcel at a time.
 */
function waybillDocs(tenantId, { ids = [], courierId = null, limit = 100 } = {}) {
  const cap = Math.min(200, Math.max(1, Number(limit) || 100));
  if (Array.isArray(ids) && ids.filter(Boolean).length) {
    return ids.filter(Boolean).slice(0, cap).map((id) => waybillDoc(tenantId, id)).filter(Boolean);
  }
  if (courierId) {
    const rows = db.all(
      "SELECT id FROM shipments WHERE tenant_id = ? AND courier_id = ? AND status IN ('pending', 'out_for_delivery') ORDER BY created_at LIMIT ?",
      [tenantId, courierId, cap]
    );
    return rows.map((row) => waybillDoc(tenantId, row.id)).filter(Boolean);
  }
  return [];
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


/**
 * Orders from the merchant's store that have no shipment yet: the shipping
 * company's inbox. Nothing here is invented; an order leaves the list the
 * moment a shipment is created for it.
 */
function incomingOrders(tenantId, limit = 100) {
  return db.all(
    `SELECT o.id, o.number, o.customer_name, o.phone, o.city, o.total, o.payment_method, o.status, o.created_at
       FROM orders o
       LEFT JOIN shipments s ON s.order_id = o.id
      WHERE o.tenant_id = ? AND s.id IS NULL
      ORDER BY o.created_at DESC
      LIMIT ?`,
    [tenantId, limit]
  );
}


/**
 * What the shipping desk actually did, counted from the shipments themselves:
 * how many were created, delivered, returned or still moving, and the money
 * collected on delivery. No estimate, no typed number.
 */
/**
 * يومية المندوب: one courier's day, and the office's answer to it.
 *
 * The parcels decide everything the sheet counts — how many he took out, how
 * many he delivered, what cash he collected and what his commission is. The one
 * number the system cannot know is what he actually handed over at the end of
 * the day, so that is the only thing stored; short and over are computed against
 * it, and nothing is ever silently rounded to "matches".
 */
function dayKey(value) {
  const text = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : new Date().toISOString().slice(0, 10);
}

function dailySheet({ tenantId, day }) {
  const date = dayKey(day);
  const couriers = db.all(
    'SELECT id, name, phone, commission_per_order FROM couriers WHERE tenant_id = ? AND is_active = 1 ORDER BY name',
    [tenantId]
  );
  const rows = couriers.map((courier) => {
    const parcels = db.all(
      `SELECT status, cod_amount FROM shipments
        WHERE tenant_id = ? AND courier_id = ? AND substr(updated_at, 1, 10) = ?`,
      [tenantId, courier.id, date]
    );
    const delivered = parcels.filter((row) => row.status === 'delivered');
    const refused = parcels.filter((row) => row.status === 'refused').length;
    const collected = delivered.reduce((sum, row) => sum + Number(row.cod_amount || 0), 0);
    const commission = Math.round(delivered.length * Number(courier.commission_per_order || 0));
    const required = Math.max(0, collected - commission);
    const saved = db.get('SELECT handed_over, note, updated_at FROM courier_days WHERE tenant_id = ? AND courier_id = ? AND day = ?', [
      tenantId,
      courier.id,
      date
    ]);
    const handed = saved ? Number(saved.handed_over || 0) : null;
    const short = handed === null ? 0 : Math.max(0, required - handed);
    const over = handed === null ? 0 : Math.max(0, handed - required);
    return {
      courierId: courier.id,
      name: courier.name,
      phone: courier.phone,
      orders: parcels.length,
      delivered: delivered.length,
      refused,
      collected,
      commission,
      required,
      handed,
      short,
      over,
      note: saved ? saved.note || '' : '',
      status: handed === null ? 'open' : short > 0 ? 'short' : over > 0 ? 'over' : 'matches'
    };
  });
  const totals = rows.reduce(
    (sum, row) => ({
      orders: sum.orders + row.orders,
      delivered: sum.delivered + row.delivered,
      collected: sum.collected + row.collected,
      commission: sum.commission + row.commission,
      required: sum.required + row.required,
      handed: sum.handed + (row.handed === null ? 0 : row.handed),
      short: sum.short + row.short,
      over: sum.over + row.over
    }),
    { orders: 0, delivered: 0, collected: 0, commission: 0, required: 0, handed: 0, short: 0, over: 0 }
  );
  return { day: date, rows, totals };
}

/** «سلّم كذا»: the one number the office types, written down with its day. */
function saveDay({ tenantId, courierId, day, handedOver, note = null, actorId = null }) {
  const date = dayKey(day);
  const courier = db.get('SELECT id, name FROM couriers WHERE id = ? AND tenant_id = ?', [courierId, tenantId]);
  if (!courier) throw new Error('المندوب مش موجود في الحساب ده');
  const amount = Math.round(Number(handedOver));
  if (!Number.isFinite(amount) || amount < 0) throw new Error('اكتب المبلغ اللي سلّمه بالأرقام، ومينفعش يكون سالب');
  const now = new Date().toISOString();
  const existing = db.get('SELECT 1 AS x FROM courier_days WHERE tenant_id = ? AND courier_id = ? AND day = ?', [tenantId, courierId, date]);
  if (existing) {
    db.run('UPDATE courier_days SET handed_over = ?, note = ?, recorded_by = ?, updated_at = ? WHERE tenant_id = ? AND courier_id = ? AND day = ?', [
      amount,
      note,
      actorId,
      now,
      tenantId,
      courierId,
      date
    ]);
  } else {
    db.run(
      `INSERT INTO courier_days (tenant_id, courier_id, day, handed_over, note, recorded_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [tenantId, courierId, date, amount, note, actorId, now, now]
    );
  }
  return { courierId, day: date, handedOver: amount };
}

function report(tenantId) {
  const byStatus = db.all(
    'SELECT status, COUNT(*) AS n FROM shipments WHERE tenant_id = ? GROUP BY status ORDER BY n DESC',
    [tenantId]
  );
  const totals = db.get(
    `SELECT COUNT(*) AS shipments,
            COALESCE(SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END), 0) AS delivered,
            COALESCE(SUM(CASE WHEN status IN ('refused', 'returning') THEN 1 ELSE 0 END), 0) AS returned,
            COALESCE(SUM(cost), 0) AS cost,
            COALESCE(SUM(CASE WHEN cod_collected = 1 THEN cod_amount ELSE 0 END), 0) AS collected
       FROM shipments WHERE tenant_id = ?`,
    [tenantId]
  );
  const byCity = db.all(
    `SELECT o.city AS city, COUNT(*) AS n
       FROM shipments s JOIN orders o ON o.id = s.order_id
      WHERE s.tenant_id = ? AND o.city IS NOT NULL
      GROUP BY o.city ORDER BY n DESC LIMIT 10`,
    [tenantId]
  );
  const reasons = db.all(
    `SELECT COALESCE(failure_reason, '—') AS reason, COUNT(*) AS n
       FROM shipments WHERE tenant_id = ? AND status IN ('refused', 'returning', 'failed')
      GROUP BY reason ORDER BY n DESC LIMIT 10`,
    [tenantId]
  );
  const shipped = Number((totals && totals.shipments) || 0);
  const delivered = Number((totals && totals.delivered) || 0);
  return {
    totals: {
      shipments: shipped,
      delivered,
      returned: Number((totals && totals.returned) || 0),
      cost: Number((totals && totals.cost) || 0),
      collected: Number((totals && totals.collected) || 0),
      deliveryRate: shipped ? Math.round((delivered / shipped) * 100) : 0
    },
    byStatus,
    byCity,
    reasons
  };
}


/**
 * Cash on delivery: what the desk expects to collect, what came back, and what
 * is still with the couriers. Every figure is a sum over the shipments' own
 * cod_amount / cod_collected columns.
 */
function codReport(tenantId) {
  const totals = db.get(
    `SELECT COALESCE(SUM(cod_amount), 0) AS expected,
            COALESCE(SUM(CASE WHEN cod_collected = 1 THEN cod_amount ELSE 0 END), 0) AS collected,
            COALESCE(SUM(CASE WHEN cod_collected = 0 THEN cod_amount ELSE 0 END), 0) AS in_field,
            COUNT(*) AS parcels
       FROM shipments WHERE tenant_id = ? AND cod_amount > 0`,
    [tenantId]
  );
  const rows = db.all(
    `SELECT s.id, s.tracking_number, s.status, s.cod_amount, s.cod_collected, s.created_at,
            o.number AS order_number, o.customer_name, o.city,
            c.name AS courier_name
       FROM shipments s
       LEFT JOIN orders o ON o.id = s.order_id
       LEFT JOIN couriers c ON c.id = s.courier_id
      WHERE s.tenant_id = ? AND s.cod_amount > 0
      ORDER BY s.cod_collected ASC, s.created_at DESC
      LIMIT 200`,
    [tenantId]
  );
  const byCourier = db.all(
    `SELECT COALESCE(c.name, '—') AS courier,
            COALESCE(SUM(CASE WHEN s.cod_collected = 0 THEN s.cod_amount ELSE 0 END), 0) AS with_courier,
            COALESCE(SUM(CASE WHEN s.cod_collected = 1 THEN s.cod_amount ELSE 0 END), 0) AS settled
       FROM shipments s LEFT JOIN couriers c ON c.id = s.courier_id
      WHERE s.tenant_id = ? AND s.cod_amount > 0
      GROUP BY courier ORDER BY with_courier DESC`,
    [tenantId]
  );
  const expected = Number((totals && totals.expected) || 0);
  const collected = Number((totals && totals.collected) || 0);
  return {
    totals: {
      expected,
      collected,
      // Whatever is expected but not yet collected is still out there; the two
      // figures are computed from the same rows so they can never disagree.
      inField: Math.max(0, expected - collected),
      parcels: Number((totals && totals.parcels) || 0)
    },
    rows,
    byCourier
  };
}


/**
 * المدفوع جزئيًا: the parcels a customer has part-paid.
 *
 * The state is on the shipment itself, so it can never drift from the COD
 * figure: what is still owed is the COD amount minus what came in. A parcel
 * with nothing paid is an ordinary COD parcel; a parcel paid in full is not in
 * this queue at all.
 */
function partialQueue(tenantId) {
  const rows = db.all(
    `SELECT s.id, s.tracking_number, s.status, s.cod_amount, s.paid_amount, s.paid_note, s.paid_at, s.created_at,
            o.number AS order_number, o.customer_name, o.phone AS customer_phone, o.city,
            c.name AS courier_name
       FROM shipments s
       LEFT JOIN orders o ON o.id = s.order_id
       LEFT JOIN couriers c ON c.id = s.courier_id
      WHERE s.tenant_id = ? AND s.paid_amount > 0 AND s.paid_amount < s.cod_amount
      ORDER BY s.created_at DESC
      LIMIT 200`,
    [tenantId]
  );
  const totals = db.get(
    `SELECT COUNT(*) AS parcels,
            COALESCE(SUM(paid_amount), 0) AS paid,
            COALESCE(SUM(cod_amount - paid_amount), 0) AS remaining
       FROM shipments
      WHERE tenant_id = ? AND paid_amount > 0 AND paid_amount < cod_amount`,
    [tenantId]
  );
  return {
    rows: rows.map((row) => ({ ...row, remaining: Math.max(0, Number(row.cod_amount) - Number(row.paid_amount)) })),
    totals: {
      parcels: Number((totals && totals.parcels) || 0),
      paid: Number((totals && totals.paid) || 0),
      remaining: Number((totals && totals.remaining) || 0)
    }
  };
}

/** What came in against one parcel. It accumulates, and never passes the COD. */
function recordPartialPayment({ tenantId, shipmentId, amount, note = null, req = null }) {
  const shipment = db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
  if (!shipment) throw new Error('الشحنة مش موجودة');
  const cod = Number(shipment.cod_amount) || 0;
  if (cod <= 0) throw new Error('الشحنة دي مفيهاش تحصيل، مفيش مبلغ يتسجل عليها');
  const value = Math.round(Number(amount));
  if (!Number.isFinite(value) || value <= 0) throw new Error('اكتب مبلغ صحيح');
  const paid = Number(shipment.paid_amount) || 0;
  if (paid + value > cod) {
    throw new Error(`المبلغ أكبر من المتبقي: فاضل ${cod - paid} من ${cod}`);
  }
  const now = new Date().toISOString();
  const next = paid + value;
  db.run('UPDATE shipments SET paid_amount = ?, paid_note = ?, paid_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [
    next,
    note || shipment.paid_note || null,
    now,
    now,
    shipmentId,
    tenantId
  ]);
  // A parcel paid in full is collected: the COD report reads the same flag, so
  // the two screens can never tell different stories about the same money.
  if (next >= cod) db.run('UPDATE shipments SET cod_collected = 1 WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
  require('../core/audit').log(req, {
    action: 'shipment.partial_payment',
    entityType: 'shipment',
    entityId: shipmentId,
    tenantId,
    meta: { amount: value, paid: next, cod }
  });
  return { paid: next, remaining: Math.max(0, cod - next), complete: next >= cod };
}

/**
 * الاسكان والإسناد: the office's assignment desk.
 *
 * A clerk picks the courier, then scans parcels one after another. Nothing is
 * assigned while he scans: the scans are a list he can see, correct and hand
 * over in one go, so a wrong parcel is deleted rather than pulled back off a
 * man who has already left with it.
 */
function assignmentDesk(tenantId, courierId = null) {
  const courierRows = db.all(
    `SELECT c.id, c.name, c.phone,
            (SELECT COUNT(*) FROM shipments s
              WHERE s.tenant_id = c.tenant_id AND s.courier_id = c.id
                AND s.status IN ('pending', 'out_for_delivery', 'postponed')) AS load
       FROM couriers c
      WHERE c.tenant_id = ? AND c.is_active = 1
      ORDER BY c.name`,
    [tenantId]
  );
  const chosen = courierId && courierRows.some((row) => row.id === courierId) ? courierId : courierRows[0] ? courierRows[0].id : null;
  const scans = chosen
    ? db.all(
        `SELECT sc.id, sc.barcode, sc.scanned_at, s.id AS shipment_id, s.tracking_number, s.status, s.cod_amount,
                o.number AS order_number, o.customer_name, o.city
           FROM shipment_scans sc
           JOIN shipments s ON s.id = sc.shipment_id
           LEFT JOIN orders o ON o.id = s.order_id
          WHERE sc.tenant_id = ? AND sc.courier_id = ?
          ORDER BY sc.scanned_at DESC`,
        [tenantId, chosen]
      )
    : [];
  const queue = db.all(
    `SELECT s.id, s.tracking_number, s.status, s.cod_amount, s.created_at,
            o.number AS order_number, o.customer_name, o.city
       FROM shipments s
       LEFT JOIN orders o ON o.id = s.order_id
      WHERE s.tenant_id = ? AND s.courier_id IS NULL AND s.status IN ('pending', 'postponed')
        -- A parcel already scanned into a run is not waiting any more: it is on
        -- the clerk's list, and counting it twice would make the desk look like
        -- it has more work than it has.
        AND s.id NOT IN (SELECT shipment_id FROM shipment_scans WHERE tenant_id = s.tenant_id)
      ORDER BY s.created_at
      LIMIT 200`,
    [tenantId]
  );
  return {
    couriers: courierRows,
    chosen,
    scans,
    queue,
    counters: { scanned: scans.length, waiting: queue.length }
  };
}

/** One barcode into the run. It assigns nothing: the hand-over does that. */
function scanParcel({ tenantId, courierId, barcode, actorId = null }) {
  const code = String(barcode || '').trim();
  if (!code) throw new Error('امسح الباركود الأول');
  const courier = db.get('SELECT * FROM couriers WHERE id = ? AND tenant_id = ? AND is_active = 1', [courierId, tenantId]);
  if (!courier) throw new Error('اختار المندوب اللي بتسلّمه الأول');
  const shipment = db.get(
    `SELECT * FROM shipments
      WHERE tenant_id = ?
        AND (tracking_number = ? OR order_id IN (SELECT id FROM orders WHERE tenant_id = ? AND number = ?))
      LIMIT 1`,
    [tenantId, code, tenantId, code]
  );
  if (!shipment) throw new Error(`مفيش شحنة بالباركود ${code}`);
  if (shipment.courier_id === courierId) throw new Error('الشحنة دي مع المندوب ده بالفعل');
  if (shipment.courier_id) {
    const holder = db.get('SELECT name FROM couriers WHERE id = ?', [shipment.courier_id]);
    throw new Error(`الشحنة دي مع ${holder ? holder.name : 'مندوب تاني'}، ومش هتتسحب منه بالمسح`);
  }
  if (shipment.status !== 'pending' && shipment.status !== 'postponed') {
    throw new Error('الشحنة دي مش في انتظار مندوب');
  }
  const already = db.get('SELECT id FROM shipment_scans WHERE tenant_id = ? AND shipment_id = ?', [tenantId, shipment.id]);
  if (already) throw new Error('الشحنة دي متسجلة في القايمة خلاص');
  db.run('INSERT INTO shipment_scans (id, tenant_id, shipment_id, courier_id, barcode, scanned_by, scanned_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    security.randomId('scn'),
    tenantId,
    shipment.id,
    courierId,
    code,
    actorId,
    new Date().toISOString()
  ]);
  return { shipment, courier };
}

/** Take one parcel back out of the run before it is handed over. */
function removeScan({ tenantId, scanId }) {
  db.run('DELETE FROM shipment_scans WHERE id = ? AND tenant_id = ?', [scanId, tenantId]);
}

/** Hand the whole run over: every scanned parcel gets the courier, in one go. */
function commitAssignment({ tenantId, courierId, actorId = null, req = null }) {
  const courier = db.get('SELECT * FROM couriers WHERE id = ? AND tenant_id = ?', [courierId, tenantId]);
  if (!courier) throw new Error('المندوب مش موجود');
  const scans = db.all('SELECT * FROM shipment_scans WHERE tenant_id = ? AND courier_id = ?', [tenantId, courierId]);
  if (!scans.length) throw new Error('مفيش شحنات ممسوحة تسلّمها');
  const now = new Date().toISOString();
  db.tx(() => {
    for (const scan of scans) {
      db.run('UPDATE shipments SET courier_id = ?, assigned_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [
        courierId,
        now,
        now,
        scan.shipment_id,
        tenantId
      ]);
    }
    db.run('DELETE FROM shipment_scans WHERE tenant_id = ? AND courier_id = ?', [tenantId, courierId]);
  });
  audit.log(req, {
    action: 'shipment.assigned_batch',
    entityType: 'courier',
    entityId: courierId,
    tenantId,
    meta: { count: scans.length, parcels: scans.map((scan) => scan.barcode) }
  });
  return { assigned: scans.length, courier };
}

/** The company's branches: the places a parcel is handed over. */
function listBranches(tenantId) {
  return db.all('SELECT * FROM shipping_branches WHERE tenant_id = ? ORDER BY name', [tenantId]);
}

function saveBranch({ tenantId, name, phone = null, governorates = '' }) {
  const now = new Date().toISOString();
  const existing = db.get('SELECT id FROM shipping_branches WHERE tenant_id = ? AND name = ?', [tenantId, name]);
  if (existing) {
    db.run('UPDATE shipping_branches SET phone = ?, governorates = ?, is_active = 1, updated_at = ? WHERE id = ?', [phone, governorates, now, existing.id]);
    return existing.id;
  }
  const branchId = `brn_${require('node:crypto').randomBytes(8).toString('hex')}`;
  db.run(
    'INSERT INTO shipping_branches (id, tenant_id, name, phone, governorates, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    [branchId, tenantId, name, phone, governorates, now, now]
  );
  return branchId;
}


/**
 * What needs attention on the desk today, derived from the shipments: parcels
 * that have been out too long, refused parcels waiting to come back, parcels
 * that failed delivery more than twice, and settlements still open.
 */
function alerts(tenantId, now = new Date()) {
  const iso = now.toISOString();
  const threeDaysAgo = new Date(now.getTime() - 3 * 86400000).toISOString();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000).toISOString();
  const late = db.all(
    `SELECT s.id, s.tracking_number, s.status, s.created_at, o.customer_name, o.city, c.name AS courier_name
       FROM shipments s
       LEFT JOIN orders o ON o.id = s.order_id
       LEFT JOIN couriers c ON c.id = s.courier_id
      WHERE s.tenant_id = ? AND s.status IN ('pending', 'out_for_delivery') AND s.created_at < ?
      ORDER BY s.created_at ASC LIMIT 50`,
    [tenantId, threeDaysAgo]
  );
  const refused = db.all(
    `SELECT s.id, s.tracking_number, s.failure_reason, s.updated_at, o.customer_name, o.city
       FROM shipments s LEFT JOIN orders o ON o.id = s.order_id
      WHERE s.tenant_id = ? AND s.status = 'refused' AND s.updated_at >= ?
      ORDER BY s.updated_at DESC LIMIT 50`,
    [tenantId, sevenDaysAgo]
  );
  const repeated = db.all(
    `SELECT s.id, s.tracking_number, s.attempt_count, o.customer_name, o.city
       FROM shipments s LEFT JOIN orders o ON o.id = s.order_id
      WHERE s.tenant_id = ? AND s.attempt_count >= 3 AND s.status IN ('pending', 'out_for_delivery')
      ORDER BY s.attempt_count DESC LIMIT 50`,
    [tenantId]
  );
  let openSettlements = [];
  try {
    openSettlements = db.all(
      "SELECT id, status, total, created_at FROM carrier_settlements WHERE tenant_id = ? AND status NOT IN ('settled', 'paid', 'closed') ORDER BY created_at DESC LIMIT 50",
      [tenantId]
    );
  } catch (err) {
    openSettlements = [];
  }
  return { late, refused, repeated, openSettlements, asOf: iso };
}


/** Pickup requests the desk has to collect, soonest first. */
function listPickups(tenantId) {
  return db.all(
    `SELECT p.*, c.name AS courier_name
       FROM shipping_pickups p LEFT JOIN couriers c ON c.id = p.courier_id
      WHERE p.tenant_id = ?
      ORDER BY p.pickup_date ASC, p.window_from ASC`,
    [tenantId]
  );
}

function createPickup({ tenantId, merchantName, pickupDate, windowFrom = null, windowTo = null, parcels = 1, courierId = null, notes = null }) {
  const now = new Date().toISOString();
  const pickupId = `pck_${require('node:crypto').randomBytes(8).toString('hex')}`;
  db.run(
    `INSERT INTO shipping_pickups (id, tenant_id, merchant_name, pickup_date, window_from, window_to, parcels, courier_id, status, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?)`,
    [pickupId, tenantId, merchantName, pickupDate, windowFrom, windowTo, Number(parcels) || 1, courierId, notes, now, now]
  );
  return pickupId;
}

function setPickupStatus({ tenantId, pickupId, status }) {
  const allowed = ['scheduled', 'collected', 'cancelled'];
  if (!allowed.includes(status)) throw new Error('unknown pickup status');
  db.run('UPDATE shipping_pickups SET status = ?, updated_at = ? WHERE tenant_id = ? AND id = ?', [status, new Date().toISOString(), tenantId, pickupId]);
}


/**
 * A month's invoice for every merchant the company ships for: how many parcels,
 * what the shipping cost, and how much cash was collected on their behalf.
 * Every figure is a sum over that merchant's own shipments.
 */
function merchantInvoices(tenantId, month = new Date().toISOString().slice(0, 7)) {
  const rows = db.all(
    `SELECT m.id, m.name, m.shipping_rate,
            COUNT(s.id) AS parcels,
            COALESCE(SUM(s.cost), 0) AS shipping_cost,
            COALESCE(SUM(CASE WHEN s.cod_collected = 1 THEN s.cod_amount ELSE 0 END), 0) AS cod_collected,
            COALESCE(SUM(CASE WHEN s.cod_collected = 0 AND s.status <> 'refused' THEN s.cod_amount ELSE 0 END), 0) AS cod_pending
       FROM ship_merchants m
       LEFT JOIN shipments s ON s.merchant_id = m.id AND substr(s.created_at, 1, 7) = ?
      WHERE m.tenant_id = ?
      GROUP BY m.id
      ORDER BY parcels DESC, m.name`,
    [month, tenantId]
  );
  const totals = rows.reduce((acc, row) => ({
    parcels: acc.parcels + Number(row.parcels || 0),
    shipping: acc.shipping + Number(row.shipping_cost || 0),
    collected: acc.collected + Number(row.cod_collected || 0),
    pending: acc.pending + Number(row.cod_pending || 0)
  }), { parcels: 0, shipping: 0, collected: 0, pending: 0 });
  return { month, rows, totals };
}

/** The company's staff, with the role each one holds. */
function staff(tenantId) {
  return db.all(
    `SELECT u.id, u.full_name, u.email, u.status, tm.role_key, tm.created_at
       FROM tenant_members tm JOIN users u ON u.id = tm.user_id
      WHERE tm.tenant_id = ?
      ORDER BY tm.created_at ASC`,
    [tenantId]
  );
}


/**
 * Adds a staff member to the company. The plan's user allowance is checked by
 * the caller through entitlements; this only writes the rows.
 */
function addStaff({ tenantId, fullName, email, roleKey = 'shipping_staff', passwordHash }) {
  const crypto = require('node:crypto');
  const now = new Date().toISOString();
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) throw new Error('البريد مطلوب');
  const existing = db.get('SELECT id FROM users WHERE email_normalized = ?', [normalized]);
  let userId = existing && existing.id;
  if (!userId) {
    userId = `usr_${crypto.randomBytes(10).toString('hex')}`;
    db.run(
      `INSERT INTO users (id, email, email_normalized, phone, full_name, password_hash, status, is_platform, locale, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?, 'active', 0, 'ar', ?, ?)`,
      [userId, normalized, normalized, fullName || normalized, passwordHash, now, now]
    );
  }
  const member = db.get('SELECT id FROM tenant_members WHERE tenant_id = ? AND user_id = ?', [tenantId, userId]);
  if (!member) {
    db.run(
      'INSERT INTO tenant_members (id, tenant_id, user_id, role_key, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [`mem_${crypto.randomBytes(8).toString('hex')}`, tenantId, userId, roleKey, 'active', now, now]
    );
  }
  return userId;
}

module.exports = {
  dailySheet,
  saveDay,
  incomingOrders,
  addStaff,
  merchantInvoices,
  staff,
  listPickups,
  createPickup,
  setPickupStatus,
  alerts,
  listBranches,
  saveBranch,
  codReport,
  partialQueue,
  assignmentDesk,
  scanParcel,
  removeScan,
  commitAssignment,
  recordPartialPayment,
  report,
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
  waybillDoc,
  waybillDocs,
  setShipmentStatus
};
