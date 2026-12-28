'use strict';
/**
 * The counter (POS).
 *
 * A counter sale is an order, not a parallel universe: it is written to the same
 * `orders` / `order_items` tables and takes stock out of the same `products`
 * column an online order does, inside one transaction. So the shop and the
 * counter cannot disagree about what is on the shelf, and an online order placed
 * a minute after a counter sale sees the stock the counter left behind.
 *
 * What lives here and nowhere else: the invoice number (allocated atomically per
 * tenant, never reused), the drawer a sale's cash belongs to, parked sales, and
 * numbered returns that restore stock and cannot refund more than was sold.
 */
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const audit = require('../core/audit');

const METHODS = ['cash', 'card', 'wallet'];
const METHOD_LABEL = { cash: 'كاش', card: 'فيزا / كارت', wallet: 'محفظة إلكترونية' };

class PosError extends Error {
  constructor(message, messageAr, status = 409, code = 'pos_error') {
    super(message);
    this.status = status;
    this.messageAr = messageAr || message;
    this.code = code;
  }
}

const nowIso = () => new Date().toISOString();
const money = (value) => Math.max(0, Math.round(Number(value) || 0));

/** A document number, allocated with one atomic statement. */
function allocateNumber(tenantId, kind) {
  db.run('INSERT OR IGNORE INTO document_counters (tenant_id, kind, next_value) VALUES (?, ?, 1)', [tenantId, kind]);
  const row = db.get(
    'UPDATE document_counters SET next_value = next_value + 1 WHERE tenant_id = ? AND kind = ? RETURNING next_value - 1 AS value',
    [tenantId, kind]
  );
  const value = row ? Number(row.value) : 0;
  const prefix = kind === 'return' ? 'RET' : 'INV';
  return `${prefix}-${String(value).padStart(6, '0')}`;
}

function nextNumberPreview(tenantId, kind) {
  const row = db.get('SELECT next_value FROM document_counters WHERE tenant_id = ? AND kind = ?', [tenantId, kind]);
  const value = row ? Number(row.next_value) : 1;
  const prefix = kind === 'return' ? 'RET' : 'INV';
  return `${prefix}-${String(value).padStart(6, '0')}`;
}

// ── Counter settings ───────────────────────────────────────────────────────
// The ceiling is the merchant's, not the code's: the owner edits it and it takes
// effect on the next sale. Ten percent is the default we told him.
const DEFAULT_MAX_DISCOUNT_PERCENT = 10;

function settingsFor(tenantId) {
  const row = db.get('SELECT * FROM pos_settings WHERE tenant_id = ?', [tenantId]);
  return {
    max_discount_percent: row ? Number(row.max_discount_percent) : DEFAULT_MAX_DISCOUNT_PERCENT,
    updated_at: row ? row.updated_at : null,
    updated_by: row ? row.updated_by : null
  };
}

function updateSettings({ tenantId, maxDiscountPercent, actor, req }) {
  const value = Math.round(Number(maxDiscountPercent));
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new PosError('The ceiling must be 0-100', 'نسبة الخصم لازم تكون بين 0 و100', 422);
  }
  const now = nowIso();
  db.run(
    `INSERT INTO pos_settings (tenant_id, max_discount_percent, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET max_discount_percent = excluded.max_discount_percent,
       updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [tenantId, value, now, actor ? actor.fullName : null]
  );
  audit.log(req, { action: 'pos.settings_updated', entityType: 'pos_settings', entityId: tenantId, tenantId, meta: { max_discount_percent: value } });
  return settingsFor(tenantId);
}

// ── Drawer ─────────────────────────────────────────────────────────────────
function currentShift(tenantId) {
  return db.get('SELECT * FROM pos_shifts WHERE tenant_id = ? AND closed_at IS NULL', [tenantId]);
}

function shiftTotals(shift) {
  if (!shift) return null;
  const sales = db.get(
    `SELECT count(*) AS count,
            coalesce(sum(CASE WHEN s.method = 'cash' THEN o.total ELSE 0 END), 0) AS cash_total,
            coalesce(sum(CASE WHEN s.method = 'card' THEN o.total ELSE 0 END), 0) AS card_total,
            coalesce(sum(CASE WHEN s.method = 'wallet' THEN o.total ELSE 0 END), 0) AS wallet_total,
            coalesce(sum(o.total), 0) AS total,
            coalesce(sum(o.discount), 0) AS discount_total,
            coalesce(sum(CASE WHEN o.discount > 0 THEN 1 ELSE 0 END), 0) AS discount_count
       FROM pos_sales s JOIN orders o ON o.id = s.order_id
      WHERE s.shift_id = ?`,
    [shift.id]
  );
  const movements = db.get(
    `SELECT coalesce(sum(CASE WHEN kind = 'in' THEN amount ELSE 0 END), 0) AS cash_in,
            coalesce(sum(CASE WHEN kind = 'out' THEN amount ELSE 0 END), 0) AS cash_out,
            count(*) AS count
       FROM pos_cash_movements WHERE shift_id = ?`,
    [shift.id]
  );
  const refunds = db.get(
    `SELECT coalesce(sum(CASE WHEN method = 'cash' THEN total ELSE 0 END), 0) AS cash_refunds,
            coalesce(sum(total), 0) AS total,
            count(*) AS count
       FROM sales_returns WHERE shift_id = ?`,
    [shift.id]
  );
  const expected = shift.opening_float + sales.cash_total + movements.cash_in - movements.cash_out - refunds.cash_refunds;
  return {
    shift,
    sales_count: sales.count,
    sales_total: sales.total,
    discount_total: sales.discount_total,
    discount_count: sales.discount_count,
    cash_sales: sales.cash_total,
    card_sales: sales.card_total,
    wallet_sales: sales.wallet_total,
    cash_in: movements.cash_in,
    cash_out: movements.cash_out,
    movement_count: movements.count,
    cash_refunds: refunds.cash_refunds,
    returns_count: refunds.count,
    returns_total: refunds.total,
    expected_cash: expected,
    counted_cash: shift.counted_cash,
    difference: shift.difference
  };
}

function openShift({ tenantId, openingFloat, actor, req }) {
  const existing = currentShift(tenantId);
  if (existing) {
    throw new PosError('A shift is already open', 'في وردية مفتوحة بالفعل. اقفلها الأول قبل ما تفتح واحدة جديدة.', 409);
  }
  const float = money(openingFloat);
  const now = nowIso();
  const id = security.randomId('shf');
  db.run(
    `INSERT INTO pos_shifts (id, tenant_id, opened_by, opened_by_name, opening_float, opened_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, tenantId, actor ? actor.id : null, actor ? actor.fullName : null, float, now]
  );
  audit.log(req, { action: 'pos.shift_opened', entityType: 'pos_shift', entityId: id, tenantId, meta: { opening_float: float } });
  return currentShift(tenantId);
}

function addCashMovement({ tenantId, kind, amount, reason, actor, req }) {
  const shift = currentShift(tenantId);
  if (!shift) throw new PosError('No open shift', 'مفيش وردية مفتوحة. افتح وردية الأول.', 409);
  if (!['in', 'out'].includes(kind)) throw new PosError('Invalid movement', 'نوع الحركة غير صحيح', 422);
  const value = money(amount);
  if (value <= 0) throw new PosError('Amount must be positive', 'اكتب مبلغ أكبر من صفر', 422);
  const why = validate.text(reason, { min: 2, max: 160 });
  if (!why) throw new PosError('A reason is required', 'السبب مطلوب لكل حركة نقدية', 422);
  if (kind === 'out' && value > shiftTotals(shift).expected_cash) {
    // Paying out more than the drawer holds is how a shift ends short with no
    // explanation; the merchant sees the number instead of discovering it later.
    throw new PosError('Payout exceeds the drawer', 'المبلغ المطلوب أكبر من النقدية اللي في الدرج', 409);
  }
  const id = security.randomId('pcm');
  db.run(
    `INSERT INTO pos_cash_movements (id, tenant_id, shift_id, kind, amount, reason, created_by, created_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, tenantId, shift.id, kind, value, why, actor ? actor.id : null, actor ? actor.fullName : null, nowIso()]
  );
  audit.log(req, { action: `pos.cash_${kind}`, entityType: 'pos_shift', entityId: shift.id, tenantId, meta: { amount: value, reason: why } });
  return shiftTotals(shift);
}

function closeShift({ tenantId, countedCash, note, actor, req }) {
  const shift = currentShift(tenantId);
  if (!shift) throw new PosError('No open shift', 'مفيش وردية مفتوحة تقفلها.', 409);
  const totals = shiftTotals(shift);
  const counted = Math.round(Number(countedCash));
  if (!Number.isFinite(counted) || counted < 0) {
    throw new PosError('Counted cash is required', 'اكتب النقدية اللي عدّيتها في الدرج', 422);
  }
  const difference = counted - totals.expected_cash;
  db.run(
    `UPDATE pos_shifts SET closed_at = ?, closed_by = ?, closed_by_name = ?, counted_cash = ?, expected_cash = ?, difference = ?, note = ?
      WHERE id = ? AND tenant_id = ? AND closed_at IS NULL`,
    [nowIso(), actor ? actor.id : null, actor ? actor.fullName : null, counted, totals.expected_cash, difference,
      validate.text(note, { max: 300 }), shift.id, tenantId]
  );
  audit.log(req, {
    action: 'pos.shift_closed',
    entityType: 'pos_shift',
    entityId: shift.id,
    tenantId,
    meta: { expected: totals.expected_cash, counted, difference }
  });
  return shiftTotals(db.get('SELECT * FROM pos_shifts WHERE id = ?', [shift.id]));
}

function listShifts(tenantId, { limit = 12 } = {}) {
  const rows = db.all('SELECT * FROM pos_shifts WHERE tenant_id = ? ORDER BY opened_at DESC LIMIT ?', [tenantId, limit]);
  return rows.map((row) => shiftTotals(row));
}

// ── Catalogue ──────────────────────────────────────────────────────────────
function saleableProduct(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    price: row.price,
    cost: row.cost,
    stock: row.stock,
    track_stock: !!row.track_stock,
    barcode: row.barcode,
    sku: row.sku,
    image_url: row.image_url
  };
}

function searchProducts(tenantId, query, { limit = 20 } = {}) {
  const q = String(query || '').trim();
  if (!q) {
    return db
      .all(
        `SELECT * FROM products WHERE tenant_id = ? AND is_active = 1 ORDER BY created_at DESC LIMIT ?`,
        [tenantId, limit]
      )
      .map(saleableProduct);
  }
  const like = `%${q}%`;
  return db
    .all(
      `SELECT * FROM products
        WHERE tenant_id = ?
          AND (name LIKE ? OR coalesce(sku, '') LIKE ? OR coalesce(barcode, '') LIKE ?)
        ORDER BY CASE WHEN coalesce(barcode, '') = ? THEN 0 WHEN name LIKE ? THEN 1 ELSE 2 END, name
        LIMIT ?`,
      [tenantId, like, like, like, q, `${q}%`, limit]
    )
    .map(saleableProduct);
}

/** A scanner types the code and presses Enter: exact match or nothing. */
function productByBarcode(tenantId, code) {
  const value = String(code || '').trim();
  if (!value) return null;
  const rows = db.all('SELECT * FROM products WHERE tenant_id = ? AND barcode = ?', [tenantId, value]);
  if (rows.length > 1) {
    throw new PosError(
      'Ambiguous barcode',
      'الباركود ده مسجل على أكتر من منتج. صلّح الباركود في المنتجات الأول.',
      409,
      'ambiguous_barcode'
    );
  }
  if (!rows.length) {
    // A scanner's Enter is often the same as a typed name: fall back to the
    // search so a cashier who typed three letters still gets the product.
    const found = searchProducts(tenantId, value, { limit: 1 });
    return found.length === 1 && String(found[0].name).includes(value) ? found[0] : null;
  }
  return saleableProduct(rows[0]);
}

function productById(tenantId, id) {
  return saleableProduct(db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ?', [tenantId, id]));
}

// ── Lines ──────────────────────────────────────────────────────────────────
/**
 * Turn whatever the screen sent into priced lines from the database.
 * The screen never dictates a price or a name: it sends a product and a
 * quantity, and the row that exists at that moment is what gets sold.
 */
function normalizeLines(tenantId, lines) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new PosError('The sale is empty', 'الفاتورة فاضية. ضيف منتج الأول.', 422);
  }
  const merged = new Map();
  for (const raw of lines) {
    const productId = raw && (raw.product_id || raw.id);
    if (!productId) continue;
    const quantity = Math.round(Number(raw.quantity || 1));
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new PosError('Invalid quantity', 'الكمية لازم تكون رقم أكبر من صفر', 422);
    }
    merged.set(productId, (merged.get(productId) || 0) + quantity);
  }
  if (merged.size === 0) throw new PosError('The sale is empty', 'الفاتورة فاضية. ضيف منتج الأول.', 422);
  const result = [];
  for (const [productId, quantity] of merged) {
    const product = db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ?', [productId, tenantId]);
    if (!product) throw new PosError('Product not found', 'المنتج ده مش موجود في متجرك', 404, 'product_not_found');
    if (product.track_stock && Number(product.stock) < quantity) {
      throw new PosError(
        'Not enough stock',
        `المخزون مش كفاية: ${product.name} متبقي ${product.stock} بس`,
        409,
        'insufficient_stock'
      );
    }
    result.push({
      product_id: product.id,
      name: product.name,
      unit_price: Number(product.price),
      unit_cost: product.cost === null || product.cost === undefined ? null : Number(product.cost),
      quantity,
      line_total: Number(product.price) * quantity,
      track_stock: !!product.track_stock,
      stock: Number(product.stock)
    });
  }
  return result;
}

const linesTotal = (lines) => lines.reduce((sum, line) => sum + line.line_total, 0);

// ── A sale ─────────────────────────────────────────────────────────────────
function completeSale({ tenantId, actor, req, lines, phone, customerName, method, tendered, note, discount, canDiscount }) {
  const payMethod = String(method || 'cash');
  if (!METHODS.includes(payMethod)) {
    throw new PosError('Unknown payment method', 'طريقة الدفع غير معروفة', 422);
  }
  const shift = currentShift(tenantId);
  if (!shift) {
    throw new PosError('Open a shift first', 'افتح وردية الأول عشان الفلوس تتحسب على درج.', 409, 'shift_required');
  }
  const priced = normalizeLines(tenantId, lines);
  const subtotal = linesTotal(priced);

  // A discount is the merchant's money, so it needs the permission, the ceiling
  // and a recorded number on the invoice. The line prices are never rewritten.
  let discountAmount = 0;
  let discountKind = null;
  let discountValue = null;
  const requestedDiscount = discount && discount.value !== undefined && discount.value !== null && discount.value !== ''
    ? Math.round(Number(discount.value))
    : 0;
  if (requestedDiscount > 0) {
    if (!canDiscount) {
      throw new PosError(
        'Discounting the counter is not permitted for this role',
        'خصم فاتورة الكاشير مسموح للكاشير ومالك الحساب بس',
        403,
        'discount_forbidden'
      );
    }
    const kind = discount.kind === 'amount' ? 'amount' : 'percent';
    const ceilingPercent = settingsFor(tenantId).max_discount_percent;
    const ceilingAmount = Math.round((subtotal * ceilingPercent) / 100);
    if (kind === 'percent') {
      if (requestedDiscount > ceilingPercent) {
        throw new PosError(
          'Discount above the merchant ceiling',
          `أقصى خصم مسموح ${ceilingPercent}% — الخصم المطلوب ${requestedDiscount}%`,
          409,
          'discount_above_limit'
        );
      }
      discountAmount = Math.round((subtotal * requestedDiscount) / 100);
    } else {
      if (requestedDiscount > ceilingAmount) {
        throw new PosError(
          'Discount above the merchant ceiling',
          `أقصى خصم مسموح ${ceilingPercent}% يعني ${ceilingAmount} ج.م — المطلوب ${requestedDiscount} ج.م`,
          409,
          'discount_above_limit'
        );
      }
      discountAmount = requestedDiscount;
    }
    if (discountAmount > subtotal) {
      throw new PosError('Discount exceeds the invoice', 'الخصم أكبر من إجمالي الفاتورة', 409, 'discount_too_large');
    }
    if (discountAmount > 0) {
      discountKind = kind;
      discountValue = requestedDiscount;
    }
  }
  const total = subtotal - discountAmount;

  let tenderedValue = total;
  let change = 0;
  if (payMethod === 'cash') {
    tenderedValue = Math.round(Number(tendered));
    if (!Number.isFinite(tenderedValue) || tenderedValue <= 0) {
      throw new PosError('Amount tendered is required', 'اكتب المبلغ اللي العميل دفعه', 422, 'tendered_required');
    }
    if (tenderedValue < total) {
      throw new PosError(
        'Tendered is less than the total',
        `المدفوع أقل من الإجمالي. ناقص ${total - tenderedValue} ج.م`,
        409,
        'underpaid'
      );
    }
    change = tenderedValue - total;
  }

  const rawPhone = String(phone || '').trim();
  let normalizedPhone = '';
  if (rawPhone) {
    normalizedPhone = validate.normalizeEgyptPhone(rawPhone);
    if (!normalizedPhone) {
      throw new PosError('Invalid phone', 'رقم الموبايل مش صحيح. اكتبه 11 رقم يبدأ بـ 01.', 422, 'invalid_phone');
    }
  }
  const name = validate.text(customerName, { max: 120 }) || 'عميل نقدي';
  const orderId = security.randomId('ord');
  const now = nowIso();

  const saved = db.tx(() => {
    const number = allocateNumber(tenantId, 'invoice');
    let customerId = null;
    if (normalizedPhone) {
      const existing = db.get('SELECT * FROM store_customers WHERE tenant_id = ? AND phone = ?', [tenantId, normalizedPhone]);
      if (existing) {
        customerId = existing.id;
      } else {
        customerId = security.randomId('cus');
        db.run(
          `INSERT INTO store_customers (id, tenant_id, email, full_name, phone, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [customerId, tenantId, `${normalizedPhone}@counter.local`, name, normalizedPhone, now, now]
        );
      }
    }
    db.run(
      `INSERT INTO orders (id, tenant_id, number, customer_id, customer_name, phone, email, address, city, notes,
         subtotal, shipping_fee, discount, total, coupon_code, payment_method, channel, status, created_at, updated_at,
         delivered_at, discount_kind, discount_value)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, 0, ?, ?, NULL, ?, 'counter', 'delivered', ?, ?, ?, ?, ?)`,
      [
        orderId,
        tenantId,
        number,
        customerId,
        name,
        normalizedPhone,
        'بيع من الكاشير',
        validate.text(note, { max: 300 }),
        subtotal,
        discountAmount,
        total,
        payMethod,
        now,
        now,
        now,
        discountKind,
        discountValue
      ]
    );
    for (const line of priced) {
      db.run(
        `INSERT INTO order_items (id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total, unit_cost)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [security.randomId('oit'), orderId, tenantId, line.product_id, line.name, line.unit_price, line.quantity, line.line_total, line.unit_cost]
      );
      if (line.track_stock) {
        // Conditional on the stock still being there: two tills selling the
        // last item at the same second cannot both succeed.
        const taken = db.run(
          'UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND stock >= ?',
          [line.quantity, now, line.product_id, tenantId, line.quantity]
        );
        if (!taken || Number(taken.changes) === 0) {
          throw new PosError('Not enough stock', `المخزون مش كفاية: ${line.name}`, 409, 'insufficient_stock');
        }
        require('./inventory').mirror({
          tenantId,
          productId: line.product_id,
          delta: -line.quantity,
          reason: 'sale',
          referenceType: 'pos_sale',
          referenceId: orderId,
          note: `كاشير: ${line.name}`
        });
      }
    }
    db.run(
      `INSERT INTO pos_sales (order_id, tenant_id, shift_id, cashier_user_id, cashier_name, method, tendered, change_due, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orderId, tenantId, shift.id, actor ? actor.id : null, actor ? actor.fullName : null, payMethod, tenderedValue, change, now]
    );
    db.run(
      `INSERT INTO order_status_history (id, order_id, tenant_id, from_status, to_status, note, created_at, actor_user_id, actor_name)
       VALUES (?, ?, ?, NULL, 'delivered', ?, ?, ?, ?)`,
      [security.randomId('osh'), orderId, tenantId, 'بيع من الكاشير — مدفوع', now, actor ? actor.id : null, actor ? actor.fullName : null]
    );
    if (customerId) {
      db.run(
        'UPDATE store_customers SET orders_count = orders_count + 1, total_spent = total_spent + ?, updated_at = ? WHERE id = ?',
        [total, now, customerId]
      );
    }
    return { number, change };
  });

  audit.log(req, {
    action: 'pos.sale',
    entityType: 'order',
    entityId: orderId,
    tenantId,
    meta: { number: saved.number, subtotal, discount: discountAmount, total, method: payMethod, change: saved.change }
  });
  const sale = getSale(tenantId, orderId);
  // The books move with the money, in the same act as the sale.
  try {
    require('./ledger').postSale({ tenantId, order: sale, actor, req });
  } catch (err) {
    require('../core/audit').log(req, {
      action: 'ledger.post_failed', entityType: 'order', entityId: orderId, tenantId, meta: { error: err.message }
    });
    throw err;
  }
  return sale;
}

function getSale(tenantId, orderId) {
  const order = db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', [orderId, tenantId]);
  if (!order) return null;
  order.items = db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY rowid', [orderId]);
  order.pos = db.get('SELECT * FROM pos_sales WHERE order_id = ?', [orderId]) || null;
  order.returns = returnsForOrder(tenantId, orderId);
  order.returned_total = order.returns.reduce((sum, row) => sum + row.total, 0);
  return order;
}

// ── Parked sales ───────────────────────────────────────────────────────────
function holdSale({ tenantId, actor, lines, phone, label, req }) {
  const priced = normalizeLines(tenantId, lines);
  const id = security.randomId('phd');
  const total = linesTotal(priced);
  db.run(
    `INSERT INTO pos_holds (id, tenant_id, label, phone, lines, total, created_by, created_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      tenantId,
      validate.text(label, { max: 80 }) || null,
      validate.text(phone, { max: 20 }) || null,
      JSON.stringify(priced),
      total,
      actor ? actor.id : null,
      actor ? actor.fullName : null,
      nowIso()
    ]
  );
  audit.log(req, { action: 'pos.sale_held', entityType: 'pos_hold', entityId: id, tenantId, meta: { total } });
  return listHolds(tenantId);
}

function listHolds(tenantId) {
  return db
    .all('SELECT * FROM pos_holds WHERE tenant_id = ? ORDER BY created_at DESC', [tenantId])
    .map((row) => ({
      ...row,
      lines: safeJson(row.lines)
    }));
}

function resumeHold({ tenantId, holdId, req }) {
  const row = db.get('SELECT * FROM pos_holds WHERE id = ? AND tenant_id = ?', [holdId, tenantId]);
  if (!row) throw new PosError('Parked sale not found', 'الفاتورة المعلّقة مش موجودة', 404, 'hold_not_found');
  db.run('DELETE FROM pos_holds WHERE id = ? AND tenant_id = ?', [holdId, tenantId]);
  audit.log(req, { action: 'pos.sale_resumed', entityType: 'pos_hold', entityId: holdId, tenantId });
  return { lines: safeJson(row.lines), phone: row.phone || '', label: row.label || '' };
}

function discardHold({ tenantId, holdId, req }) {
  const row = db.get('SELECT * FROM pos_holds WHERE id = ? AND tenant_id = ?', [holdId, tenantId]);
  if (!row) throw new PosError('Parked sale not found', 'الفاتورة المعلّقة مش موجودة', 404, 'hold_not_found');
  db.run('DELETE FROM pos_holds WHERE id = ? AND tenant_id = ?', [holdId, tenantId]);
  audit.log(req, { action: 'pos.sale_discarded', entityType: 'pos_hold', entityId: holdId, tenantId });
  return true;
}

function safeJson(value) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

// ── Returns ────────────────────────────────────────────────────────────────
function returnsForOrder(tenantId, orderId) {
  const rows = db.all('SELECT * FROM sales_returns WHERE tenant_id = ? AND order_id = ? ORDER BY created_at DESC', [orderId, tenantId]);
  for (const row of rows) {
    row.items = db.all('SELECT * FROM sales_return_items WHERE return_id = ?', [row.id]);
  }
  return rows;
}

/** Everything the return screen needs, from the invoice number alone. */
function invoiceByNumber(tenantId, number) {
  const value = String(number || '').trim();
  if (!value) throw new PosError('Invoice number is required', 'اكتب رقم الفاتورة الأول', 422);
  let order = db.get('SELECT * FROM orders WHERE tenant_id = ? AND upper(number) = upper(?)', [tenantId, value]);
  if (!order) {
    // The cashier reads the number off the printed receipt, so he may type the
    // digits alone, with or without the zeros. Same invoice, not a second one.
    const digits = value.replace(/[^0-9]/g, '').replace(/^0+/, '');
    if (digits) {
      const rows = db.all(
        "SELECT * FROM orders WHERE tenant_id = ? AND upper(number) LIKE 'INV-%' AND CAST(substr(upper(number), 5) AS INTEGER) = ?",
        [tenantId, Number(digits)]
      );
      if (rows.length > 1) throw new PosError('Ambiguous invoice', 'في أكتر من فاتورة بالرقم ده، اكتب الرقم كامل', 409, 'invoice_ambiguous');
      order = rows[0] || null;
    }
  }
  if (!order) throw new PosError('Invoice not found', 'مفيش فاتورة بالرقم ده', 404, 'invoice_not_found');
  const items = db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY rowid', [order.id]);
  for (const item of items) {
    const sold = Number(item.quantity);
    const returned = db.get('SELECT coalesce(sum(quantity), 0) AS q FROM sales_return_items WHERE order_item_id = ?', [item.id]).q;
    item.returned_quantity = Number(returned);
    item.returnable_quantity = Math.max(0, sold - Number(returned));
    item.paid_total = paidForLine(order, item);
  }
  order.items = items;
  order.pos = db.get('SELECT * FROM pos_sales WHERE order_id = ?', [order.id]) || null;
  order.returns = returnsForOrder(tenantId, order.id);
  order.returned_total = order.returns.reduce((sum, row) => sum + row.total, 0);
  order.fully_returned = items.every((item) => item.returnable_quantity === 0);
  return order;
}

/** What a line actually cost the customer, after its share of the discount. */
function paidForLine(order, item) {
  if (!order.discount || !order.subtotal) return Number(item.line_total);
  return Math.round((Number(item.line_total) * (Number(order.subtotal) - Number(order.discount))) / Number(order.subtotal));
}

function createReturn({ tenantId, actor, req, number, lines, reason, method }) {
  const order = invoiceByNumber(tenantId, number);
  const shift = currentShift(tenantId);
  if (!shift) throw new PosError('Open a shift first', 'افتح وردية الأول عشان المرتجع يتحسب على درج.', 409, 'shift_required');
  const payMethod = METHODS.includes(String(method)) ? String(method) : (order.pos ? order.pos.method : 'cash');

  const requested = new Map();
  for (const raw of Array.isArray(lines) ? lines : []) {
    const itemId = raw && (raw.order_item_id || raw.id);
    const quantity = Math.round(Number(raw && raw.quantity));
    if (!itemId || !Number.isFinite(quantity) || quantity <= 0) continue;
    requested.set(itemId, (requested.get(itemId) || 0) + quantity);
  }
  if (requested.size === 0) {
    throw new PosError('Nothing to return', 'اختار منتج واحد على الأقل بكمية ترجّعها', 422, 'empty_return');
  }

  const chosen = [];
  for (const [itemId, quantity] of requested) {
    const item = order.items.find((row) => row.id === itemId);
    if (!item) throw new PosError('Line not on this invoice', 'المنتج ده مش في الفاتورة دي', 422, 'line_not_found');
    if (quantity > item.returnable_quantity) {
      throw new PosError(
        'Return exceeds what was sold',
        `${item.name}: المتاح للإرجاع ${item.returnable_quantity} بس`,
        409,
        'over_return'
      );
    }
    const linePaid = paidForLine(order, item);
    const refund = Math.round((linePaid * quantity) / Number(item.quantity));
    chosen.push({
      item,
      quantity,
      line_total: refund,
      unit_price: Math.round(refund / quantity)
    });
  }
  const total = chosen.reduce((sum, row) => sum + row.line_total, 0);
  const now = nowIso();

  const saved = db.tx(() => {
    const numberOut = allocateNumber(tenantId, 'return');
    const id = security.randomId('ret');
    db.run(
      `INSERT INTO sales_returns (id, tenant_id, number, order_id, shift_id, method, total, reason, created_by, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, tenantId, numberOut, order.id, shift.id, payMethod, total, validate.text(reason, { max: 300 }),
        actor ? actor.id : null, actor ? actor.fullName : null, now]
    );
    for (const row of chosen) {
      db.run(
        `INSERT INTO sales_return_items (id, return_id, tenant_id, order_item_id, product_id, name, unit_price, quantity, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [security.randomId('rit'), id, tenantId, row.item.id, row.item.product_id, row.item.name, row.unit_price, row.quantity, row.line_total]
      );
      if (row.item.product_id) {
        const product = db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ?', [row.item.product_id, tenantId]);
        if (product && product.track_stock) {
          db.run('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [
            row.quantity,
            now,
            product.id,
            tenantId
          ]);
          require('./inventory').mirror({
            tenantId,
            productId: product.id,
            delta: row.quantity,
            reason: 'sale_return',
            referenceType: 'sales_return',
            referenceId: id,
            note: `مرتجع كاشير: ${row.item.name}`,
            req
          });
        }
      }
    }
    db.run(
      `INSERT INTO order_status_history (id, order_id, tenant_id, from_status, to_status, note, created_at, actor_user_id, actor_name)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
      [security.randomId('osh'), order.id, tenantId, 'returned', `مرتجع ${numberOut} بمبلغ ${total}`, now, actor ? actor.id : null, actor ? actor.fullName : null]
    );
    return { id, number: numberOut };
  });

  audit.log(req, {
    action: 'pos.return',
    entityType: 'sales_return',
    entityId: saved.id,
    tenantId,
    meta: { number: saved.number, invoice: order.number, total, method: payMethod }
  });
  const doc = db.get('SELECT * FROM sales_returns WHERE id = ?', [saved.id]);
  doc.items = db.all('SELECT * FROM sales_return_items WHERE return_id = ?', [saved.id]);
  doc.order = { id: order.id, number: order.number };
  // What came back to the shelf is what the books give back as cost.
  doc.cost_total = doc.items.reduce((sum, item) => {
    const line = db.get('SELECT coalesce(unit_cost, 0) AS c FROM order_items WHERE id = ?', [item.order_item_id]);
    return sum + Math.round(Number(line ? line.c : 0) * Number(item.quantity));
  }, 0);
  require('./ledger').postReturn({ tenantId, order, document: doc, actor, req });
  return doc;
}

function listReturns(tenantId, { limit = 20 } = {}) {
  const rows = db.all('SELECT * FROM sales_returns WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?', [tenantId, limit]);
  for (const row of rows) {
    row.items = db.all('SELECT * FROM sales_return_items WHERE return_id = ?', [row.id]);
    row.invoice_number = (db.get('SELECT number FROM orders WHERE id = ?', [row.order_id]) || {}).number || null;
  }
  return rows;
}

module.exports = {
  METHODS,
  DEFAULT_MAX_DISCOUNT_PERCENT,
  settingsFor,
  updateSettings,
  METHOD_LABEL,
  PosError,
  allocateNumber,
  nextNumberPreview,
  currentShift,
  shiftTotals,
  openShift,
  addCashMovement,
  closeShift,
  listShifts,
  searchProducts,
  productByBarcode,
  productById,
  normalizeLines,
  linesTotal,
  completeSale,
  getSale,
  holdSale,
  listHolds,
  resumeHold,
  discardHold,
  invoiceByNumber,
  createReturn,
  listReturns
};
