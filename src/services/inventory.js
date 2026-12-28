'use strict';
/**
 * Warehouses and the stock ledger.
 *
 * One rule holds this module together: the truth is the movement ledger, the
 * level is its running total per warehouse, and products.stock is the sum of
 * the levels. Every change goes through move(), which writes the movement and
 * re-syncs both totals, so a number can never drift from its reason.
 */
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const audit = require('../core/audit');

const REASONS = {
  opening: ['رصيد افتتاحي', 'Opening balance'],
  purchase_receipt: ['استلام مشتريات', 'Purchase receipt'],
  sale: ['بيع', 'Sale'],
  sale_return: ['مرتجع بيع', 'Sale return'],
  transfer_in: ['تحويل وارد', 'Transfer in'],
  transfer_out: ['تحويل صادر', 'Transfer out'],
  count_adjust: ['تسوية جرد', 'Stock count'],
  damage: ['تالف', 'Damage'],
  manual: ['تسوية يدوية', 'Manual adjustment']
};

function reasonLabel(reason) {
  const pair = REASONS[reason];
  return pair ? pair[0] : reason;
}

function listWarehouses(tenantId) {
  return db.all('SELECT * FROM warehouses WHERE tenant_id = ? ORDER BY is_default DESC, name COLLATE NOCASE', [tenantId]);
}

function getWarehouse(tenantId, warehouseId) {
  return db.get('SELECT * FROM warehouses WHERE id = ? AND tenant_id = ?', [warehouseId, tenantId]);
}

/** The tenant's default warehouse, created on first use. */
function ensureDefaultWarehouse(tenantId) {
  const existing = db.get('SELECT * FROM warehouses WHERE tenant_id = ? AND is_default = 1', [tenantId]);
  if (existing) return existing;
  const any = db.get('SELECT * FROM warehouses WHERE tenant_id = ? ORDER BY created_at LIMIT 1', [tenantId]);
  if (any) {
    db.run('UPDATE warehouses SET is_default = 1 WHERE id = ?', [any.id]);
    return getWarehouse(tenantId, any.id);
  }
  const now = new Date().toISOString();
  const id = security.randomId('wh');
  db.run(
    `INSERT INTO warehouses (id, tenant_id, name, code, is_default, is_active, created_at, updated_at)
     VALUES (?, ?, 'المخزن الرئيسي', 'MAIN', 1, 1, ?, ?)`,
    [id, tenantId, now, now]
  );
  // Seed the opening balance from whatever products.stock already says, so the
  // ledger starts from the shop's real number instead of from zero.
  for (const product of db.all('SELECT id, stock FROM products WHERE tenant_id = ?', [tenantId])) {
    const qty = Number(product.stock || 0);
    if (!qty) continue;
    db.run(
      `INSERT INTO inventory_levels (tenant_id, warehouse_id, product_id, qty, reorder_point, updated_at)
       VALUES (?, ?, ?, ?, 0, ?)
       ON CONFLICT(tenant_id, warehouse_id, product_id) DO NOTHING`,
      [tenantId, id, product.id, qty, now]
    );
    db.run(
      `INSERT INTO inventory_movements (id, tenant_id, warehouse_id, product_id, delta, qty_after, reason, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'opening', 'رصيد افتتاحي من المخزون الحالي', ?)`,
      [security.randomId('mov'), tenantId, id, product.id, qty, qty, now]
    );
  }
  return getWarehouse(tenantId, id);
}

function saveWarehouse({ tenantId, warehouseId = null, data = {}, req }) {
  const name = validate.text(data.name, { min: 2, max: 80 });
  if (!name) throw new Error('اسم المخزن مطلوب');
  const now = new Date().toISOString();
  if (warehouseId) {
    const existing = getWarehouse(tenantId, warehouseId);
    if (!existing) throw new Error('Warehouse not found');
    db.run('UPDATE warehouses SET name = ?, code = ?, address = ?, phone = ?, is_active = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [
      name,
      validate.text(data.code, { max: 20 }),
      validate.text(data.address, { max: 200 }),
      data.phone ? validate.displayPhone(data.phone) : null,
      data.is_active === undefined || data.is_active ? 1 : 0,
      now,
      warehouseId,
      tenantId
    ]);
    audit.log(req, { action: 'inventory.warehouse_updated', entityType: 'warehouse', entityId: warehouseId, tenantId });
    return getWarehouse(tenantId, warehouseId);
  }
  const id = security.randomId('wh');
  db.run(
    `INSERT INTO warehouses (id, tenant_id, name, code, address, phone, is_default, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`,
    [id, tenantId, name, validate.text(data.code, { max: 20 }), validate.text(data.address, { max: 200 }), data.phone ? validate.displayPhone(data.phone) : null, now, now]
  );
  audit.log(req, { action: 'inventory.warehouse_created', entityType: 'warehouse', entityId: id, tenantId });
  return getWarehouse(tenantId, id);
}

function levels(tenantId, { warehouseId = null, productId = null } = {}) {
  const where = ['l.tenant_id = ?'];
  const params = [tenantId];
  if (warehouseId) {
    where.push('l.warehouse_id = ?');
    params.push(warehouseId);
  }
  if (productId) {
    where.push('l.product_id = ?');
    params.push(productId);
  }
  return db.all(
    `SELECT l.*, p.name AS product_name, p.sku, p.barcode, w.name AS warehouse_name
       FROM inventory_levels l
       JOIN products p ON p.id = l.product_id
       JOIN warehouses w ON w.id = l.warehouse_id
      WHERE ${where.join(' AND ')}
      ORDER BY p.name COLLATE NOCASE`,
    params
  );
}

/** Total on hand for a product across every warehouse. */
function stockOf(tenantId, productId) {
  const row = db.get('SELECT coalesce(sum(qty), 0) AS total FROM inventory_levels WHERE tenant_id = ? AND product_id = ?', [tenantId, productId]);
  return Number(row ? row.total : 0);
}

function syncProductStock(tenantId, productId) {
  db.run('UPDATE products SET stock = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [stockOf(tenantId, productId), new Date().toISOString(), productId, tenantId]);
}

/**
 * The one way stock changes. `delta` is signed. The movement is written even
 * when the delta is zero (a count that matched), so the ledger shows the count
 * happened.
 */
function move({ tenantId, warehouseId, productId, delta, reason, referenceType = null, referenceId = null, note = null, req = null, actor = null }) {
  const warehouse = getWarehouse(tenantId, warehouseId);
  if (!warehouse) throw new Error('المخزن مش موجود');
  const product = db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ?', [productId, tenantId]);
  if (!product) throw new Error('المنتج مش موجود');
  const value = Math.round(Number(delta) || 0);
  if (!REASONS[reason]) throw new Error('سبب الحركة غير معروف');
  const now = new Date().toISOString();

  const current = db.get('SELECT * FROM inventory_levels WHERE tenant_id = ? AND warehouse_id = ? AND product_id = ?', [tenantId, warehouseId, productId]);
  const before = current ? Number(current.qty) : 0;
  const after = before + value;
  if (after < 0) throw new Error(`الكمية في المخزن مش كفاية — المتاح ${before}`);

  if (current) {
    db.run('UPDATE inventory_levels SET qty = ?, updated_at = ? WHERE tenant_id = ? AND warehouse_id = ? AND product_id = ?', [after, now, tenantId, warehouseId, productId]);
  } else {
    db.run(
      `INSERT INTO inventory_levels (tenant_id, warehouse_id, product_id, qty, reorder_point, updated_at) VALUES (?, ?, ?, ?, 0, ?)`,
      [tenantId, warehouseId, productId, after, now]
    );
  }
  const id = security.randomId('mov');
  db.run(
    `INSERT INTO inventory_movements (id, tenant_id, warehouse_id, product_id, delta, qty_after, reason, reference_type, reference_id, note, actor_user_id, actor_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      tenantId,
      warehouseId,
      productId,
      value,
      after,
      reason,
      referenceType,
      referenceId,
      validate.text(note, { max: 300 }),
      actor ? actor.id : req && req.user ? req.user.id : null,
      actor ? actor.fullName || actor.name : req && req.user ? req.user.fullName : null,
      now
    ]
  );
  syncProductStock(tenantId, productId);
  if (req) audit.log(req, { action: 'inventory.movement', entityType: 'product', entityId: productId, tenantId, meta: { reason, delta: value, warehouse: warehouseId } });
  return db.get('SELECT * FROM inventory_movements WHERE id = ?', [id]);
}


/**
 * Mirror a stock change another service has already applied to products.stock.
 *
 * The counter and the storefront change the total directly, inside their own
 * transactions, because they must be able to refuse a sale when the stock is
 * gone. For a tenant that keeps one warehouse (which is every tenant until they
 * create a second), the total is the truth: this mirrors it into that
 * warehouse's level and writes the movement that explains it. Once a product is
 * split across warehouses the ledger is the truth instead, and the change is
 * applied to the default warehouse's level only.
 */
function mirror({ tenantId, productId, delta, reason, referenceType = null, referenceId = null, note = null, req = null }) {
  const value = Math.round(Number(delta) || 0);
  if (!value || !REASONS[reason]) return null;
  const product = db.get('SELECT stock FROM products WHERE id = ? AND tenant_id = ?', [productId, tenantId]);
  if (!product) return null;

  const warehouse = ensureDefaultWarehouse(tenantId);
  const now = new Date().toISOString();
  const total = Number(product.stock || 0);
  const levelRows = db.all('SELECT * FROM inventory_levels WHERE tenant_id = ? AND product_id = ?', [tenantId, productId]);
  const level = levelRows.find((row) => row.warehouse_id === warehouse.id) || null;
  let after;

  if (levelRows.length <= 1) {
    // One warehouse: the total is the truth, so the level is set to it.
    after = total;
    if (level) {
      db.run('UPDATE inventory_levels SET qty = ?, updated_at = ? WHERE tenant_id = ? AND warehouse_id = ? AND product_id = ?', [
        total,
        now,
        tenantId,
        warehouse.id,
        productId
      ]);
    } else {
      db.run(
        'INSERT INTO inventory_levels (tenant_id, warehouse_id, product_id, qty, reorder_point, updated_at) VALUES (?, ?, ?, ?, 0, ?)',
        [tenantId, warehouse.id, productId, total, now]
      );
    }
  } else {
    // Split across warehouses: move this warehouse's level by the delta and
    // leave the total the caller set alone.
    after = Math.max(0, (level ? Number(level.qty) : 0) + value);
    if (level) {
      db.run('UPDATE inventory_levels SET qty = ?, updated_at = ? WHERE tenant_id = ? AND warehouse_id = ? AND product_id = ?', [
        after,
        now,
        tenantId,
        warehouse.id,
        productId
      ]);
    } else {
      db.run(
        'INSERT INTO inventory_levels (tenant_id, warehouse_id, product_id, qty, reorder_point, updated_at) VALUES (?, ?, ?, ?, 0, ?)',
        [tenantId, warehouse.id, productId, after, now]
      );
    }
  }

  db.run(
    `INSERT INTO inventory_movements (id, tenant_id, warehouse_id, product_id, delta, qty_after, reason, reference_type, reference_id, note, actor_user_id, actor_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      security.randomId('mov'),
      tenantId,
      warehouse.id,
      productId,
      value,
      after,
      reason,
      referenceType,
      referenceId,
      validate.text(note, { max: 300 }),
      req && req.user ? req.user.id : null,
      req && req.user ? req.user.fullName : null,
      now
    ]
  );
  return after;
}

function transfer({ tenantId, fromWarehouseId, toWarehouseId, productId, qty, note = null, req = null }) {
  const amount = Math.round(Number(qty) || 0);
  if (amount <= 0) throw new Error('الكمية لازم تكون أكبر من صفر');
  if (fromWarehouseId === toWarehouseId) throw new Error('اختار مخزنين مختلفين');
  const reference = security.randomId('trf');
  move({ tenantId, warehouseId: fromWarehouseId, productId, delta: -amount, reason: 'transfer_out', referenceType: 'transfer', referenceId: reference, note, req });
  move({ tenantId, warehouseId: toWarehouseId, productId, delta: amount, reason: 'transfer_in', referenceType: 'transfer', referenceId: reference, note, req });
  return { reference, qty: amount };
}

/** A stock count: the counted number replaces the level, and the difference is the movement. */
function count({ tenantId, warehouseId, productId, counted, note = null, req = null }) {
  const target = Math.max(0, Math.round(Number(counted) || 0));
  const current = db.get('SELECT qty FROM inventory_levels WHERE tenant_id = ? AND warehouse_id = ? AND product_id = ?', [tenantId, warehouseId, productId]);
  const before = current ? Number(current.qty) : 0;
  return move({ tenantId, warehouseId, productId, delta: target - before, reason: 'count_adjust', referenceType: 'count', note: note || `جرد: ${before} ← ${target}`, req });
}

function movements(tenantId, { limit = 100, productId = null, warehouseId = null } = {}) {
  const where = ['m.tenant_id = ?'];
  const params = [tenantId];
  if (productId) {
    where.push('m.product_id = ?');
    params.push(productId);
  }
  if (warehouseId) {
    where.push('m.warehouse_id = ?');
    params.push(warehouseId);
  }
  return db.all(
    `SELECT m.*, p.name AS product_name, p.sku, w.name AS warehouse_name
       FROM inventory_movements m
       LEFT JOIN products p ON p.id = m.product_id
       LEFT JOIN warehouses w ON w.id = m.warehouse_id
      WHERE ${where.join(' AND ')}
      ORDER BY m.created_at DESC, m.rowid DESC
      LIMIT ?`,
    [...params, Math.min(500, Math.max(1, Number(limit) || 100))]
  );
}

/** Products at or below their reorder point in any warehouse. */
function lowStock(tenantId) {
  return db.all(
    `SELECT p.id, p.name, p.sku, w.name AS warehouse_name, l.qty, l.reorder_point
       FROM inventory_levels l
       JOIN products p ON p.id = l.product_id
       JOIN warehouses w ON w.id = l.warehouse_id
      WHERE l.tenant_id = ? AND l.reorder_point > 0 AND l.qty <= l.reorder_point
      ORDER BY (l.qty - l.reorder_point), p.name COLLATE NOCASE`,
    [tenantId]
  );
}

function setReorderPoint({ tenantId, warehouseId, productId, point }) {
  const value = Math.max(0, Math.round(Number(point) || 0));
  const now = new Date().toISOString();
  const current = db.get('SELECT * FROM inventory_levels WHERE tenant_id = ? AND warehouse_id = ? AND product_id = ?', [tenantId, warehouseId, productId]);
  if (current) {
    db.run('UPDATE inventory_levels SET reorder_point = ?, updated_at = ? WHERE tenant_id = ? AND warehouse_id = ? AND product_id = ?', [value, now, tenantId, warehouseId, productId]);
  } else {
    db.run('INSERT INTO inventory_levels (tenant_id, warehouse_id, product_id, qty, reorder_point, updated_at) VALUES (?, ?, ?, 0, ?, ?)', [tenantId, warehouseId, productId, value, now]);
  }
  return value;
}

module.exports = {
  REASONS,
  reasonLabel,
  listWarehouses,
  getWarehouse,
  ensureDefaultWarehouse,
  saveWarehouse,
  levels,
  stockOf,
  move,
  mirror,
  transfer,
  count,
  movements,
  lowStock,
  setReorderPoint
};
