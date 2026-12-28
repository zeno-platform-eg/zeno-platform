'use strict';
/**
 * Counter (POS) endpoints. Registered from src/api/endpoints.js so the router
 * and the OpenAPI document stay generated from one table.
 *
 * The cashier screen is the only consumer: it holds no prices of its own and
 * every number it shows comes back from these endpoints, read from the database
 * at that moment.
 */
module.exports = function registerPosEndpoints({ def, ApiError, pos, rbac }) {
  const fail = (err) => {
    if (err instanceof pos.PosError) throw new ApiError(err.status, err.code, err.message, err.messageAr);
    throw err;
  };

  const screen = (ctx) => {
    const shift = pos.currentShift(ctx.tenant.id);
    return {
      status: 200,
      body: {
        shift,
        totals: shift ? pos.shiftTotals(shift) : null,
        holds: pos.listHolds(ctx.tenant.id),
        next_invoice: pos.nextNumberPreview(ctx.tenant.id, 'invoice'),
        next_return: pos.nextNumberPreview(ctx.tenant.id, 'return'),
        products: pos.searchProducts(ctx.tenant.id, '', { limit: 12 }),
        methods: pos.METHODS.map((key) => ({ key, label: pos.METHOD_LABEL[key] })),
        settings: pos.settingsFor(ctx.tenant.id),
        // Whether this session may discount is decided here, from the role
        // table, and enforced again on the sale itself.
        can_discount: !!(rbac && rbac.can(ctx.req, 'app.pos.discount'))
      }
    };
  };

  def({
    method: 'GET',
    path: '/tenant/pos',
    tags: ['pos'],
    summary: 'The cashier screen: open shift, totals, parked sales, quick products',
    auth: 'tenant',
    permission: 'app.pos.view',
    handler: screen
  });

  def({
    method: 'GET',
    path: '/tenant/pos/products',
    tags: ['pos'],
    summary: 'Search the catalogue by name, SKU or barcode',
    auth: 'tenant',
    permission: 'app.pos.view',
    query: ['q'],
    handler: (ctx) => ({
      status: 200,
      body: { products: pos.searchProducts(ctx.tenant.id, ctx.query.q || '', { limit: 20 }) }
    })
  });

  def({
    method: 'POST',
    path: '/tenant/pos/scan',
    tags: ['pos'],
    summary: 'Resolve a scanned barcode to one product',
    auth: 'tenant',
    permission: 'app.pos.sell',
    csrf: true,
    body: { code: 'string' },
    handler: (ctx) => {
      try {
        const product = pos.productByBarcode(ctx.tenant.id, ctx.body.code);
        if (!product) throw new ApiError(404, 'barcode_not_found', 'No product with that barcode', 'مفيش منتج بالباركود ده');
        return { status: 200, body: { product } };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'POST',
    path: '/tenant/pos/sales',
    tags: ['pos'],
    summary: 'Complete a counter sale: order, stock, invoice number and drawer in one transaction',
    auth: 'tenant',
    permission: 'app.pos.sell',
    csrf: true,
    idempotent: true,
    body: { lines: 'array of {product_id, quantity}', phone: 'string', customer_name: 'string', method: 'cash|card|wallet', tendered: 'number', note: 'string', discount_kind: 'percent|amount', discount_value: 'number' },
    handler: (ctx) => {
      try {
        const sale = pos.completeSale({
          tenantId: ctx.tenant.id,
          actor: ctx.user,
          req: ctx.req,
          lines: ctx.body.lines,
          phone: ctx.body.phone,
          customerName: ctx.body.customer_name,
          method: ctx.body.method,
          tendered: ctx.body.tendered,
          note: ctx.body.note,
          discount: { kind: ctx.body.discount_kind, value: ctx.body.discount_value },
          canDiscount: !!(rbac && rbac.can(ctx.req, 'app.pos.discount'))
        });
        return { status: 201, body: { sale, totals: pos.shiftTotals(pos.currentShift(ctx.tenant.id)) } };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'GET',
    path: '/tenant/pos/sales/:id',
    tags: ['pos'],
    summary: 'One counter sale with its lines, drawer and returns',
    auth: 'tenant',
    permission: 'app.pos.view',
    handler: (ctx) => {
      const sale = pos.getSale(ctx.tenant.id, ctx.params.id);
      if (!sale) throw new ApiError(404, 'sale_not_found', 'Sale not found', 'الفاتورة مش موجودة');
      return { status: 200, body: { sale } };
    }
  });

  def({
    method: 'POST',
    path: '/tenant/pos/holds',
    tags: ['pos'],
    summary: 'Park a sale and carry on with the next customer',
    auth: 'tenant',
    permission: 'app.pos.sell',
    csrf: true,
    body: { lines: 'array', phone: 'string', label: 'string' },
    handler: (ctx) => {
      try {
        return {
          status: 201,
          body: { holds: pos.holdSale({ tenantId: ctx.tenant.id, actor: ctx.user, req: ctx.req, lines: ctx.body.lines, phone: ctx.body.phone, label: ctx.body.label }) }
        };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'GET',
    path: '/tenant/pos/holds',
    tags: ['pos'],
    summary: 'Parked sales waiting to be resumed',
    auth: 'tenant',
    permission: 'app.pos.view',
    handler: (ctx) => ({ status: 200, body: { holds: pos.listHolds(ctx.tenant.id) } })
  });

  def({
    method: 'POST',
    path: '/tenant/pos/holds/:id/resume',
    tags: ['pos'],
    summary: 'Resume a parked sale onto the screen',
    auth: 'tenant',
    permission: 'app.pos.sell',
    csrf: true,
    handler: (ctx) => {
      try {
        return { status: 200, body: { resumed: pos.resumeHold({ tenantId: ctx.tenant.id, holdId: ctx.params.id, req: ctx.req }), holds: pos.listHolds(ctx.tenant.id) } };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'POST',
    path: '/tenant/pos/holds/:id/discard',
    tags: ['pos'],
    summary: 'Throw a parked sale away',
    auth: 'tenant',
    permission: 'app.pos.sell',
    csrf: true,
    handler: (ctx) => {
      try {
        pos.discardHold({ tenantId: ctx.tenant.id, holdId: ctx.params.id, req: ctx.req });
        return { status: 200, body: { holds: pos.listHolds(ctx.tenant.id) } };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'GET',
    path: '/tenant/pos/invoices/:number',
    tags: ['pos'],
    summary: 'Look an invoice up by its number, with what is still returnable',
    auth: 'tenant',
    permission: 'app.pos.return',
    handler: (ctx) => {
      try {
        return { status: 200, body: { invoice: pos.invoiceByNumber(ctx.tenant.id, ctx.params.number) } };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'POST',
    path: '/tenant/pos/returns',
    tags: ['pos'],
    summary: 'Return against an invoice: numbered document, stock restored, refund capped at what was sold',
    auth: 'tenant',
    permission: 'app.pos.return',
    csrf: true,
    idempotent: true,
    body: { number: 'string', lines: 'array of {order_item_id, quantity}', reason: 'string', method: 'cash|card|wallet' },
    handler: (ctx) => {
      try {
        const doc = pos.createReturn({
          tenantId: ctx.tenant.id,
          actor: ctx.user,
          req: ctx.req,
          number: ctx.body.number,
          lines: ctx.body.lines,
          reason: ctx.body.reason,
          method: ctx.body.method
        });
        return { status: 201, body: { return: doc, totals: pos.shiftTotals(pos.currentShift(ctx.tenant.id)) } };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'GET',
    path: '/tenant/pos/returns',
    tags: ['pos'],
    summary: 'Return documents issued at the counter',
    auth: 'tenant',
    permission: 'app.pos.return',
    handler: (ctx) => ({ status: 200, body: { returns: pos.listReturns(ctx.tenant.id) } })
  });

  def({
    method: 'POST',
    path: '/tenant/pos/shifts',
    tags: ['pos'],
    summary: 'Open a shift with the counted opening float',
    auth: 'tenant',
    permission: 'app.pos.shift',
    csrf: true,
    body: { opening_float: 'number' },
    handler: (ctx) => {
      try {
        pos.openShift({ tenantId: ctx.tenant.id, openingFloat: ctx.body.opening_float, actor: ctx.user, req: ctx.req });
        return { status: 201, body: { shift: pos.currentShift(ctx.tenant.id), totals: pos.shiftTotals(pos.currentShift(ctx.tenant.id)) } };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'POST',
    path: '/tenant/pos/shifts/movements',
    tags: ['pos'],
    summary: 'Record cash in or cash out with a reason',
    auth: 'tenant',
    permission: 'app.pos.shift',
    csrf: true,
    body: { kind: 'in|out', amount: 'number', reason: 'string' },
    handler: (ctx) => {
      try {
        return {
          status: 201,
          body: { totals: pos.addCashMovement({ tenantId: ctx.tenant.id, kind: ctx.body.kind, amount: ctx.body.amount, reason: ctx.body.reason, actor: ctx.user, req: ctx.req }) }
        };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'POST',
    path: '/tenant/pos/shifts/close',
    tags: ['pos'],
    summary: 'Close the shift with the counted cash and record the difference',
    auth: 'tenant',
    permission: 'app.pos.shift',
    csrf: true,
    body: { counted_cash: 'number', note: 'string' },
    handler: (ctx) => {
      try {
        return {
          status: 200,
          body: { totals: pos.closeShift({ tenantId: ctx.tenant.id, countedCash: ctx.body.counted_cash, note: ctx.body.note, actor: ctx.user, req: ctx.req }) }
        };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'GET',
    path: '/tenant/pos/settings',
    tags: ['pos'],
    summary: 'The counter settings: the discount ceiling and whether this session may discount',
    auth: 'tenant',
    permission: 'app.pos.view',
    handler: (ctx) => ({
      status: 200,
      body: {
        settings: pos.settingsFor(ctx.tenant.id),
        can_discount: !!(rbac && rbac.can(ctx.req, 'app.pos.discount')),
        can_manage: !!(rbac && rbac.can(ctx.req, 'app.pos.settings'))
      }
    })
  });

  def({
    method: 'POST',
    path: '/tenant/pos/settings',
    tags: ['pos'],
    summary: 'Set the maximum counter discount percentage (the owner only)',
    auth: 'tenant',
    permission: 'app.pos.settings',
    csrf: true,
    body: { max_discount_percent: 'number 0-100' },
    handler: (ctx) => {
      try {
        return {
          status: 200,
          body: { settings: pos.updateSettings({ tenantId: ctx.tenant.id, maxDiscountPercent: ctx.body.max_discount_percent, actor: ctx.user, req: ctx.req }) }
        };
      } catch (err) {
        return fail(err);
      }
    }
  });

  def({
    method: 'GET',
    path: '/tenant/pos/shifts',
    tags: ['pos'],
    summary: 'Shift history with expected cash, counted cash and the difference',
    auth: 'tenant',
    permission: 'app.pos.view',
    handler: (ctx) => ({ status: 200, body: { shifts: pos.listShifts(ctx.tenant.id) } })
  });
};
