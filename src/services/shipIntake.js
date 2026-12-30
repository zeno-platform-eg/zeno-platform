'use strict';
/**
 * الاستلام — a shipping desk takes a parcel in.
 *
 * Two doors, one record. A clerk at the counter writes a walk-in parcel by hand,
 * and the day's list arrives as a spreadsheet from a merchant or a branch. Both
 * end in the same place: an order in the company's own book, one line of what is
 * inside, and a shipment the rest of the system already reads — the COD report,
 * the courier run, the settlements, the waybill.
 *
 * Nothing here talks to a store. A shipping company has no shop of its own, and
 * a parcel that arrives at its counter never had an order anywhere: the desk is
 * where that parcel's order is born.
 */
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const audit = require('../core/audit');

const MAX_ROWS = 300;
const MAX_MONEY = 10000000;

/** A counter number, allocated with one atomic statement. */
function take(tenantId, kind) {
  db.run('INSERT OR IGNORE INTO document_counters (tenant_id, kind, next_value) VALUES (?, ?, 1)', [tenantId, kind]);
  const row = db.get(
    'UPDATE document_counters SET next_value = next_value + 1 WHERE tenant_id = ? AND kind = ? RETURNING next_value - 1 AS value',
    [tenantId, kind]
  );
  return row ? Number(row.value) : 1;
}

/**
 * The waybill number the desk issues.
 *
 * Two letters, the year, and a sequence that never repeats for that company:
 * `SH26000014`. It is short enough to read down a phone line and it is what the
 * barcode on the waybill encodes, so a scan at the door returns exactly this.
 */
function nextWaybillNumber(tenantId) {
  const year = String(new Date().getFullYear()).slice(-2);
  return `SH${year}${String(take(tenantId, 'ship_waybill')).padStart(6, '0')}`;
}

/** The order number a walk-in parcel carries in the company's own book. */
function nextIntakeNumber(tenantId) {
  return `W-${String(take(tenantId, 'ship_intake')).padStart(6, '0')}`;
}

function money(value) {
  const raw = String(value === undefined || value === null ? '' : value).replace(/[^\d.-]/g, '');
  const number = Math.round(Number(raw) || 0);
  if (!Number.isFinite(number)) return 0;
  return Math.min(MAX_MONEY, Math.max(0, number));
}

function quantity(value) {
  const number = Math.round(Number(String(value === undefined || value === null ? '' : value).replace(/[^\d]/g, '')) || 0);
  if (!Number.isFinite(number) || number < 1) return 0;
  return Math.min(999, number);
}

function grams(value) {
  const number = Math.round(Number(String(value === undefined || value === null ? '' : value).replace(/[^\d]/g, '')) || 0);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.min(200000, number);
}

/**
 * A phone a courier can actually dial.
 *
 * An Egyptian mobile is stored in its national form (`01012345678`) because that
 * is what the courier's own phone shows. A number that is not a mobile — a
 * landline, or a number written with a country code we do not recognise — is
 * still accepted when it carries enough digits to dial, instead of turning a
 * clerk away at the counter.
 */
function phoneOf(raw) {
  const value = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!value) return null;
  const canonical = validate.normalizeEgyptPhone(value);
  if (canonical) return { value: validate.displayPhone(canonical), canonical };
  const digits = value.replace(/[^\d+]/g, '');
  if (digits.replace(/\D/g, '').length >= 7) return { value: digits, canonical: digits };
  return null;
}

/** What the clerk typed, cleaned, with the mistakes named in Arabic. */
function readForm(data = {}) {
  const phone = phoneOf(data.phone);
  const values = {
    name: validate.text(data.name, { max: 80 }) || '',
    phone: String(data.phone === undefined || data.phone === null ? '' : data.phone).trim(),
    phone_normalized: phone ? phone.value : '',
    governorate: validate.text(data.governorate, { max: 60 }) || '',
    area: validate.text(data.area, { max: 60 }) || '',
    address: validate.text(data.address, { max: 200 }) || '',
    merchant_id: String(data.merchant_id || '').trim(),
    merchant_name: validate.text(data.merchant_name, { max: 80 }) || '',
    product: validate.text(data.product, { max: 120 }) || '',
    quantity: quantity(data.quantity),
    price: money(data.price),
    shipping: money(data.shipping),
    cod: data.cod === undefined || data.cod === null || String(data.cod).trim() === '' ? null : money(data.cod),
    weight_g: grams(data.weight_g),
    notes: validate.text(data.notes, { max: 300 }) || ''
  };
  const errors = {};
  if (values.name.length < 2) errors.name = 'اكتب اسم العميل — حرفين على الأقل';
  if (!phone) errors.phone = 'رقم الموبايل مش صح — اكتبه زي 01012345678';
  if (!values.governorate) errors.governorate = 'اكتب المحافظة';
  if (!values.address) errors.address = 'اكتب العنوان بالتفصيل — المندوب لازم يلاقي المكان';
  if (!values.product) errors.product = 'اكتب المنتج أو البيان اللي جوه الشحنة';
  if (!values.quantity) errors.quantity = 'الكمية لازم تكون ١ على الأقل';
  const subtotal = values.price * values.quantity;
  values.subtotal = subtotal;
  // The COD is not derived here. At this point the shipping price is still only
  // what the clerk typed, and he types nothing most of the time; a COD filled in
  // now would be the goods alone while the total carried the zone or the policy
  // fee, and the courier would be sent to collect less than the parcel costs.
  // create() derives it once the shipping price is final.
  values.total = subtotal + values.shipping;
  return { values, errors };
}

/**
 * Writes one parcel in: the order, the line, and the shipment.
 *
 * The order is born "shipped" because it is born in the desk: there is nothing
 * to prepare and nobody to confirm it. The parcel's own lifecycle starts at
 * «جديدة», which is where the desk picks it up.
 */
function create({ tenantId, data, actor = null, req = null }) {
  const { values, errors } = readForm(data);
  // الشحن: اللي الكاتب كتبه بيده، وإلا سعر المنطقة اللي المحافظة دي واقعة فيها،
  // وإلا الافتراضي اللي في إعدادات السياسة. السعر اللي بيحدد الشحنة هو سعر
  // المكتب نفسه، مش رقم مخترع في الشاشة.
  const typedShipping = String(data && data.shipping !== undefined && data.shipping !== null ? data.shipping : '').trim() !== '';
  if (!typedShipping) {
    const zone = require('./shipping').feeFor(tenantId, values.governorate);
    values.shipping = zone ? Number(zone.fee) : require('./shipPolicy').get(tenantId).defaultShippingPrice;
    values.shipping_source = zone ? 'zone' : 'policy';
    values.shipping_zone = zone ? zone.zone : null;
  } else {
    values.shipping_source = 'typed';
    values.shipping_zone = null;
  }
  // The shipping price is final now, so the total and the cash the courier
  // collects are both derived from it. A COD the clerk typed still wins: it is
  // his instruction about what to collect, and it is never overwritten.
  values.total = values.subtotal + values.shipping;
  if (values.cod === null) values.cod = values.total;
  if (Object.keys(errors).length) {
    const err = new Error(Object.values(errors)[0]);
    err.fields = errors;
    err.values = values;
    err.code = 'INVALID_INTAKE';
    throw err;
  }

  // The merchant on the parcel: a row in the company's merchant list when the
  // clerk picked one, the typed name when he did not.
  let merchantName = values.merchant_name || null;
  let merchantId = null;
  if (values.merchant_id) {
    const merchant = db.get('SELECT id, name FROM ship_merchants WHERE id = ? AND tenant_id = ?', [values.merchant_id, tenantId]);
    if (merchant) {
      merchantId = merchant.id;
      merchantName = merchant.name;
    }
  }

  const now = new Date().toISOString();
  const orderId = security.randomId('ord');
  const shipmentId = security.randomId('shp');
  const orderNumber = nextIntakeNumber(tenantId);
  const tracking = nextWaybillNumber(tenantId);
  const actorId = actor && actor.id ? actor.id : req && req.user ? req.user.id : null;

  db.tx(() => {
    db.run(
      `INSERT INTO orders (id, tenant_id, number, customer_name, phone, email, address, city, area, notes, subtotal, shipping_fee, discount, total,
         coupon_code, payment_method, status, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, ?, NULL, 'cod', 'shipped', 'ship_intake', ?, ?)`,
      [
        orderId,
        tenantId,
        orderNumber,
        values.name,
        values.phone_normalized,
        values.address,
        values.governorate,
        values.area || null,
        values.notes || null,
        values.subtotal,
        values.shipping,
        values.total,
        now,
        now
      ]
    );
    db.run(
      'INSERT INTO order_items (id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)',
      [security.randomId('oit'), orderId, tenantId, values.product, values.price, values.quantity, values.subtotal]
    );
    db.run(
      'INSERT INTO order_status_history (id, order_id, tenant_id, from_status, to_status, note, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?)',
      [security.randomId('osh'), orderId, tenantId, 'shipped', 'اتسجلت في مكتب الشحن', now]
    );
    db.run(
      `INSERT INTO shipments (id, tenant_id, order_id, carrier_name, tracking_number, waybill_url, status, cost, cod_amount, notes, created_at, updated_at,
         source, weight_g, merchant_id, merchant_name, created_by, shipping_source, shipping_zone)
       VALUES (?, ?, ?, NULL, ?, NULL, 'pending', ?, ?, ?, ?, ?, 'walk_in', ?, ?, ?, ?, ?, ?)`,
      [
        shipmentId,
        tenantId,
        orderId,
        tracking,
        values.shipping,
        values.cod,
        values.notes || null,
        now,
        now,
        values.weight_g,
        merchantId,
        merchantName,
        actorId,
        values.shipping_source || null,
        values.shipping_zone || null
      ]
    );
  });

  const lifecycle = require('./shipLifecycle');
  lifecycle.open({ tenantId, shipmentId, status: 'new', actor, req, reason: 'استلام في المكتب' });
  lifecycle.snapshotTariff({
    tenantId,
    shipmentId,
    tariff: {
      carrier_cost: values.shipping,
      cod: values.cod,
      zone: values.governorate,
      source: 'ship_intake'
    }
  });
  audit.log(req, {
    action: 'shipping.shipment_intake',
    entityType: 'shipment',
    entityId: shipmentId,
    tenantId,
    meta: { tracking, order: orderNumber, cod: values.cod, source: 'walk_in' }
  });

  return {
    shipment: db.get('SELECT * FROM shipments WHERE id = ?', [shipmentId]),
    order: db.get('SELECT * FROM orders WHERE id = ?', [orderId]),
    tracking
  };
}

// ── A day's list, as a spreadsheet ─────────────────────────────────────────

/** Header names the desk's template uses, and the ones people actually type. */
const COLUMNS = {
  name: ['اسم العميل', 'الاسم', 'العميل', 'المستلم', 'اسم المستلم', 'name', 'customer', 'customer name', 'receiver'],
  phone: ['الموبايل', 'الموبيل', 'الهاتف', 'التليفون', 'رقم الموبايل', 'الرقم', 'phone', 'mobile', 'tel'],
  governorate: ['المحافظة', 'محافظة', 'governorate', 'province'],
  area: ['المنطقة', 'المنطقه', 'منطقة', 'area', 'district'],
  address: ['العنوان', 'عنوان', 'address'],
  merchant_name: ['التاجر', 'تاجر', 'المتجر', 'merchant', 'shop'],
  product: ['المنتج', 'منتج', 'الصنف', 'البيان', 'product', 'item'],
  quantity: ['الكمية', 'كمية', 'العدد', 'quantity', 'qty'],
  price: ['السعر', 'سعر المنتج', 'price'],
  shipping: ['سعر الشحن', 'الشحن', 'تكلفة الشحن', 'shipping', 'shipping price'],
  cod: ['التحصيل', 'المطلوب تحصيله', 'مبلغ التحصيل', 'cod', 'cod amount', 'collect'],
  weight_g: ['الوزن', 'الوزن (جرام)', 'الوزن بالجرام', 'weight', 'weight g'],
  notes: ['ملاحظات', 'ملاحظة', 'notes', 'note']
};

/** The template the desk hands out, in the same order the form asks. */
const TEMPLATE_HEADERS = [
  'اسم العميل',
  'الموبايل',
  'المحافظة',
  'المنطقة',
  'العنوان',
  'التاجر',
  'المنتج',
  'الكمية',
  'السعر',
  'سعر الشحن',
  'التحصيل',
  'الوزن',
  'ملاحظات'
];

function normalizeHeader(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[\u064B-\u0652\u0670]/g, '')
    .replace(/[()\[\]{}_\-–—:،,.*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const HEADER_MAP = Object.entries(COLUMNS).reduce((acc, [key, names]) => {
  for (const name of names) acc[normalizeHeader(name)] = key;
  return acc;
}, {});

/** One CSV line, honouring quotes, doubled quotes and commas inside them. */
function splitCsvLine(line) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells;
}

function rowsFromCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = clean.split('\n').filter((line) => line.trim() !== '');
  return lines.map(splitCsvLine);
}

async function rowsFromXlsx(buffer) {
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const matrix = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = [];
    // exceljs numbers columns from 1 and leaves holes; read them by index.
    for (let index = 1; index <= sheet.columnCount; index += 1) {
      const cell = row.getCell(index);
      const value = cell && cell.value && typeof cell.value === 'object' && 'text' in cell.value ? cell.value.text : cell && cell.value;
      values.push(value === undefined || value === null ? '' : String(value));
    }
    matrix.push(values);
  });
  return matrix;
}

/** Turn a header row plus data rows into objects the form reader understands. */
function tableToRecords(matrix) {
  if (!matrix || !matrix.length) return [];
  const header = matrix[0].map((cell) => HEADER_MAP[normalizeHeader(cell)] || null);
  const records = [];
  for (let index = 1; index < matrix.length; index += 1) {
    const row = matrix[index];
    const record = {};
    let filled = 0;
    header.forEach((key, column) => {
      if (!key) return;
      const value = row[column];
      if (value === undefined || value === null || String(value).trim() === '') return;
      record[key] = String(value).trim();
      filled += 1;
    });
    if (filled) records.push({ line: index + 1, record });
  }
  return records;
}

/**
 * The day's list, one row at a time.
 *
 * A bad row is reported with its line number and the rest of the batch still
 * lands: an office importing forty parcels must not lose thirty-nine of them
 * because one phone number was mistyped. Nothing is written for the failed row.
 */
function importRows({ tenantId, rows, actor = null, req = null }) {
  const created = [];
  const failed = [];
  for (const { line, record } of rows.slice(0, MAX_ROWS)) {
    try {
      const made = create({ tenantId, data: record, actor, req });
      created.push({ line, tracking: made.tracking, name: made.order.customer_name, id: made.shipment.id });
    } catch (err) {
      failed.push({ line, message: err.message, name: record.name || '' });
    }
  }
  const skipped = Math.max(0, rows.length - MAX_ROWS);
  audit.log(req, {
    action: 'shipping.intake_imported',
    entityType: 'shipment',
    entityId: null,
    tenantId,
    meta: { created: created.length, failed: failed.length, skipped }
  });
  return { created, failed, skipped, total: Math.min(rows.length, MAX_ROWS) };
}

async function importFile({ tenantId, buffer, text, actor = null, req = null }) {
  let matrix = [];
  const bytes = buffer && buffer.length ? buffer : null;
  const pasted = text === undefined || text === null ? '' : String(text);
  const isZip = bytes && bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (isZip) matrix = await rowsFromXlsx(bytes);
  else matrix = rowsFromCsv(pasted.trim() ? pasted : bytes ? bytes.toString('utf8') : '');
  const rows = tableToRecords(matrix);
  if (!rows.length) {
    const err = new Error('الملف فاضي أو العناوين مش مفهومة — نزّل القالب واملا فيه');
    err.code = 'EMPTY_IMPORT';
    throw err;
  }
  return importRows({ tenantId, rows, actor, req });
}

/** The CSV template, with the column names the reader recognises. */
function templateCsv() {
  return `${TEMPLATE_HEADERS.join(',')}\n`;
}

/** The last parcels the desk wrote itself, so a clerk can check his own work. */
function recent(tenantId, limit = 10) {
  return db.all(
    `SELECT s.id, s.tracking_number, s.cod_amount, s.created_at, s.merchant_name, o.number AS order_number,
            o.customer_name, o.phone, o.city, o.area
       FROM shipments s JOIN orders o ON o.id = s.order_id
      WHERE s.tenant_id = ? AND s.source IN ('walk_in', 'handoff')
      ORDER BY s.created_at DESC LIMIT ?`,
    [tenantId, limit]
  );
}

function merchants(tenantId) {
  return db.all('SELECT id, name FROM ship_merchants WHERE tenant_id = ? AND is_active = 1 ORDER BY name', [tenantId]);
}

module.exports = {
  create,
  importFile,
  importRows,
  readForm,
  templateCsv,
  nextWaybillNumber,
  recent,
  merchants,
  rowsFromCsv,
  tableToRecords,
  TEMPLATE_HEADERS,
  MAX_ROWS
};
