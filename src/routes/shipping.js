'use strict';
/** Shipping pages: delivery zones and (later) shipments. */
const express = require('express');
const http = require('../core/http');
const rbac = require('../core/rbac');
const errorView = require('../views/error');
const shipping = require('../services/shipping');
const views = require('../views/shipping');
const returnViews = require('../views/returns');
const printViews = require('../views/print');
const carriers = require('../services/carriers');
const returns = require('../services/returns');
const carrierWebhooks = require('../services/carriers/webhooks');
const settlements = require('../services/settlements');
const couriers = require('../services/couriers');
const courierViews = require('../views/couriers');
const merchantViews = require('../views/shipMerchants');
const shipMerchants = require('../services/shipMerchants');

const page = require('./pageContext');
const { bi } = require('../core/i18n');

const router = express.Router();

function denied(res) {
  return errorView.send(res, 403, {
    titleAr: 'مش مسموح',
    titleEn: 'Not allowed',
    messageAr: 'الحساب ده مش عنده صلاحية إدارة الشحن.',
    messageEn: 'This account cannot manage shipping.'
  });
}

router.get('/', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const zones = shipping.listZones(req.tenant.id);
    const shipments = shipping.listShipments(req.tenant.id);
    const carrierRows = carriers.listConnections(req.tenant.id);
    const carrierLogs = carriers.recentLogs(req.tenant.id, null, 10);
    const webhookStates = carrierRows.map((carrier) => carrierWebhooks.webhookState(req.tenant.id, carrier.carrier));
    const attemptRows = shipments.filter((row) => row.carrier_code).slice(0, 12).map((row) => ({ ...row, attempts: returns.attempts(req.tenant.id, row.id) }));
    const openReturns = returns.list(req.tenant.id).filter((row) => ['requested', 'in_transit', 'received'].includes(row.status));
    const coverageRows = shipping.coverage(req.tenant.id, 'shipblu');
    const coverageSummary = coverageRows.reduce((acc, row) => {
      const key = row.governorate || '—';
      acc[key] = acc[key] || { governorate: key, cities: new Set(), zones: 0 };
      acc[key].cities.add(row.city);
      if (row.zone_id) acc[key].zones += 1;
      return acc;
    }, {});
    const coverage = Object.values(coverageSummary).map((entry) => ({ governorate: entry.governorate, cities: entry.cities.size, zones: entry.zones }));
    const canConnect = rbac.can(req, 'app.shipping.carriers');
    const editing = req.query.zone ? zones.find((zone) => zone.id === req.query.zone) || null : null;
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'الشحن', 'Shipping'),
        active: 'shipping',
        subtitle: bi(req.locale, 'مناطق التوصيل وأسعارها', 'Delivery zones and their prices'),
        body: views.zonesPage(ctx, { zones, shipments, editing, carriers: carrierRows, carrierLogs, webhooks: webhookStates, coverage, attemptRows, openReturns, reasons: returns.REASONS, canConnect })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/merchants', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.ship.merchants')) return denied(res);
    const ctx = await page.ctxFor(req);
    const merchants = shipMerchants.list(req.tenant.id);
    const rows = merchants.map((merchant) => shipMerchants.statement(req.tenant.id, merchant.id));
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'التجار', 'Merchants'),
        active: 'merchants',
        subtitle: bi(req.locale, 'كل تاجر بسعره ورصيده وكشف حسابه', 'Every merchant, his price, his balance and his statement'),
        body: merchantViews.merchantsPage(ctx, { merchants, rows })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/merchants', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.ship.merchants')) return denied(res);
    shipMerchants.save({ tenantId: req.tenant.id, data: req.body, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتضاف التاجر.', 'Merchant added.') });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, '/ship/merchants');
});

router.get('/merchants/:id', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.ship.merchants')) return denied(res);
    const ctx = await page.ctxFor(req);
    const statement = shipMerchants.statement(req.tenant.id, req.params.id);
    const unassigned = shipping.listShipments(req.tenant.id).filter((row) => !row.merchant_id);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: statement.merchant.name,
        active: 'merchants',
        subtitle: bi(req.locale, 'كشف حسابه من شحناته', 'His statement, computed from his parcels'),
        body: merchantViews.merchantPage(ctx, { statement, unassigned })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/merchants/:id/assign', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.ship.merchants')) return denied(res);
    shipMerchants.assignShipment({ tenantId: req.tenant.id, shipmentId: String(req.body.shipment_id || ''), merchantId: req.params.id });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتربطت الشحنة بالتاجر.', 'Parcel attached to the merchant.') });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, `/ship/merchants/${encodeURIComponent(req.params.id)}`);
});

router.get('/shipments/:id/history', async (req, res, next) => {
  try {
    const ctx = await page.ctxFor(req);
    const shipment = shipping.shipmentById(req.tenant.id, req.params.id);
    if (!shipment) {
      return errorView.send(res, 404, {
        titleAr: 'الشحنة مش موجودة',
        titleEn: 'Shipment not found',
        messageAr: 'مفيش شحنة بالرقم ده في حسابك.',
        messageEn: 'No shipment with that id in this account.'
      });
    }
    const lifecycle = require('../services/shipLifecycle');
    const rows = lifecycle.history(req.tenant.id, shipment.id);
    const chain = lifecycle.verifyChain(req.tenant.id, shipment.id);
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'سجل حالة الشحنة', 'Shipment transition log'),
        active: 'desk',
        subtitle: bi(req.locale, 'مين غيّر الحالة وامتى وليه', 'Who moved it, when and why'),
        body: views.historyPage(ctx, { shipment, rows, chain })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/couriers', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const ctx = await page.ctxFor(req);
    // The PIN hash never leaves the server, not even into a template.
    const rows = couriers.list(req.tenant.id).map((row) => ({ ...row, has_login: !!row.pin_hash, pin_hash: undefined }));
    const rounds = rows.map((courier) => couriers.round({ tenantId: req.tenant.id, courierId: courier.id }));
    const unassigned = shipping
      .listShipments(req.tenant.id)
      .filter((row) => !row.courier_id && !['delivered', 'cancelled', 'returned'].includes(row.status));
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'المناديب', 'Couriers'),
        active: 'couriers',
        subtitle: bi(req.locale, 'كل مندوب وشحناته وفلوسه', "Every courier, his round and his money"),
        body: courierViews.couriersPage(ctx, { couriers: rows, rounds, unassigned })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/couriers', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    couriers.save({ tenantId: req.tenant.id, data: req.body });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم إضافة المندوب.', 'Courier added.') });
    return res.redirect(303, '/ship/couriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/couriers');
  }
});

router.post('/couriers/:id/login', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const disabled = String(req.body.status || '') === 'disabled';
    await couriers.setLogin({
      tenantId: req.tenant.id,
      courierId: req.params.id,
      phone: req.body.phone,
      pin: req.body.pin,
      status: disabled ? 'disabled' : 'active'
    });
    http.setFlash(res, {
      type: 'ok',
      message: disabled
        ? bi(req.locale, 'اتوقف دخول المندوب للبوابة.', 'Courier portal sign-in is disabled.')
        : bi(req.locale, 'المندوب يقدر يدخل بوابة المندوب بالرقم والرمز.', 'The courier can sign in with the phone and PIN.')
    });
    return res.redirect(303, '/ship/couriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/couriers');
  }
});

router.post('/couriers/:id/assign', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    couriers.assign({ tenantId: req.tenant.id, shipmentId: req.body.shipment_id, courierId: req.params.id });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم تسليم الشحنة للمندوب.', 'Shipment assigned to the courier.') });
    return res.redirect(303, '/ship/couriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/couriers');
  }
});

router.post('/zones', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.settings')) return denied(res);
    shipping.saveZone({ tenantId: req.tenant.id, data: req.body, actor: req.user, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم حفظ المنطقة.', 'Zone saved.') });
    return res.redirect(303, '/ship');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship');
  }
});

router.post('/zones/:id', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.settings')) return denied(res);
    shipping.saveZone({ tenantId: req.tenant.id, zoneId: req.params.id, data: req.body, actor: req.user, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم تحديث المنطقة.', 'Zone updated.') });
    return res.redirect(303, '/ship');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, `/ship?zone=${encodeURIComponent(req.params.id)}`);
  }
});

router.post('/zones/:id/delete', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.settings')) return denied(res);
    shipping.deleteZone({ tenantId: req.tenant.id, zoneId: req.params.id, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'تم حذف المنطقة.', 'Zone deleted.') });
    return res.redirect(303, '/ship');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship');
  }
});

router.post('/carriers/:code', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    carriers.saveConnection({
      tenantId: req.tenant.id,
      carrier: req.params.code,
      apiKey: req.body.api_key,
      environment: req.body.environment,
      zoneId: req.body.zone_id,
      packageSize: req.body.package_size,
      actor: req.user,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'المفتاح اتخزن مشفّر. اختبر الاتصال عشان الحالة تتغير.', 'The key is stored encrypted. Test the connection to change the status.') });
    return res.redirect(303, '/ship#carriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/carriers/:code/test', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const result = await carriers.testConnection({ tenantId: req.tenant.id, carrier: req.params.code, actor: req.user, req });
    http.setFlash(res, {
      type: result.ok ? 'ok' : 'error',
      message: result.ok
        ? bi(req.locale, `الاتصال ناجح: الشركة ردّت بعدد ${result.governorates ?? '—'} محافظة.`, `Connected: the carrier answered with ${result.governorates ?? '—'} governorates.`)
        : bi(req.locale, `الاتصال فشل: ${result.error || 'خطأ غير معروف'}`, `The connection failed: ${result.error || 'unknown error'}`)
    });
    return res.redirect(303, '/ship#carriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/shipments/from-order', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const number = String(req.body.order_number || '').trim();
    const order = shipping.orderByNumber(req.tenant.id, number);
    if (!order) throw new Error('مفيش طلب بالرقم ده — no order with that number');
    const shipment = await carriers.createShipment({
      tenantId: req.tenant.id,
      carrier: String(req.body.carrier || 'shipblu'),
      orderId: order.id,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, `اتعملت الشحنة، بوليصة ${shipment.tracking_number}`, `Shipment created, waybill ${shipment.tracking_number}`) });
    return res.redirect(303, `/ship/waybills/${encodeURIComponent(shipment.id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/shipments/:id/sync', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.orders')) return denied(res);
    const result = await carriers.syncShipment({ tenantId: req.tenant.id, shipmentId: req.params.id, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, `حالة الشحنة عند الشركة: ${result.shipment.status}`, `Carrier status: ${result.shipment.status}`) });
    return res.redirect(303, `/app/store/orders/${encodeURIComponent(result.shipment.order_id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship');
  }
});

router.post('/shipments/:id/label', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const result = await carriers.fetchLabel({ tenantId: req.tenant.id, shipmentId: req.params.id, req });
    if (!result.ok) {
      http.setFlash(res, { type: 'error', message: bi(req.locale, `الشركة مردّتش بوليصة: ${result.error}`, `The carrier returned no label: ${result.error}`) });
    } else {
      http.setFlash(res, { type: 'ok', message: bi(req.locale, `نزلت بوليصة الشركة (${Math.round(result.bytes / 1024)} كيلوبايت).`, `The carrier's own label was downloaded (${Math.round(result.bytes / 1024)} KB).`) });
    }
    return res.redirect(303, '/ship#carriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/carriers/:carrier/webhook', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const base = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const result = await carrierWebhooks.register({ tenantId: req.tenant.id, carrier: req.params.carrier, baseUrl: base, req });
    http.setFlash(
      res,
      result.ok
        ? { type: 'ok', message: bi(req.locale, 'اتسجّل الـwebhook عند الشركة.', 'The webhook was registered with the carrier.') }
        : { type: 'error', message: bi(req.locale, `الشركة رفضت التسجيل: ${result.error}`, `The carrier refused the registration: ${result.error}`) }
    );
    return res.redirect(303, '/ship#carriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.post('/carriers/:carrier/coverage', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const result = await carriers.importCoverage({
      tenantId: req.tenant.id,
      carrier: req.params.carrier,
      req,
      governorateId: req.body.governorate_id || null
    });
    http.setFlash(res, {
      type: 'ok',
      message: bi(
        req.locale,
        `اتقرأت تغطية الشركة: ${result.rows} منطقة في ${result.governorates} محافظة.`,
        `The carrier's coverage was read: ${result.rows} zones across ${result.governorates} governorates.`
      )
    });
    return res.redirect(303, '/ship#carriers');
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship#carriers');
  }
});

router.get('/settlements', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const ctx = await page.ctxFor(req);
    const list = settlements.list(req.tenant.id);
    const open = req.query.settlement ? settlements.detail(req.tenant.id, req.query.settlement) : null;
    return res.type('html').send(
      require('../views/shipShell').page(ctx, {
        title: bi(req.locale, 'التسويات', 'Settlements'),
        active: 'shipping',
        subtitle: bi(req.locale, 'التحصيل عند الاستلام ومطابقته مع تحويل الشركة', 'Cash on delivery, reconciled against the carrier transfer'),
        body: views.settlementsPage(ctx, { list, open })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/settlements', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const created = settlements.build({
      tenantId: req.tenant.id,
      carrier: String(req.body.carrier || 'shipblu'),
      from: req.body.from || null,
      to: req.body.to || null,
      expectedDate: req.body.expected_date || null,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, `اتعملت تسوية ${created.number}: ${created.shipments_count} شحنة، صافي مستحق ${created.net_due} ج.م.`, `Statement ${created.number} built: ${created.shipments_count} shipments, net due ${created.net_due} EGP.`) });
    return res.redirect(303, `/ship/settlements?settlement=${encodeURIComponent(created.id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship/settlements');
  }
});

router.post('/settlements/:id/transfer', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    settlements.recordTransfer({
      tenantId: req.tenant.id,
      id: req.params.id,
      amount: req.body.amount,
      reference: req.body.reference,
      transferredAt: req.body.transferred_at || null,
      notes: req.body.notes || null,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتسجل التحويل والفرق.', 'The transfer and its difference were recorded.') });
    return res.redirect(303, `/ship/settlements?settlement=${encodeURIComponent(req.params.id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, `/ship/settlements?settlement=${encodeURIComponent(req.params.id)}`);
  }
});

router.get('/settlements/:id/export', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.shipping.carriers')) return denied(res);
    const body = settlements.csv(req.tenant.id, req.params.id);
    if (!body) return errorView.send(res, 404, { titleAr: 'التسوية مش موجودة', titleEn: 'Settlement not found', messageAr: 'مش موجودة.', messageEn: 'That statement does not exist.' });
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="settlement-${req.params.id}.csv"`);
    return res.send(body);
  } catch (err) {
    return next(err);
  }
});

router.get('/waybills/:id', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.orders')) return denied(res);
    const shipment = shipping.shipmentById(req.tenant.id, req.params.id);
    if (!shipment) {
      return errorView.send(res, 404, {
        titleAr: 'الشحنة مش موجودة',
        titleEn: 'Shipment not found',
        messageAr: 'الشحنة مش موجودة.',
        messageEn: 'That shipment does not exist.'
      });
    }
    const order = shipping.orderById(req.tenant.id, shipment.order_id);
    const store = require('../services/store').ensureStore(req.tenant.id);
    return res.type('html').send(printViews.waybill({ locale: req.locale, store, branding: require('../services/tenants').branding(req.tenant.id), tenantId: req.tenant.id, order, shipment }));
  } catch (err) {
    return next(err);
  }
});

router.post('/shipments', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.orders')) return denied(res);
    const shipment = shipping.createShipment({ tenantId: req.tenant.id, orderId: String(req.body.order_id || ''), data: req.body, req });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتعملت الشحنة.', 'Shipment created.') });
    return res.redirect(303, `/app/store/orders/${encodeURIComponent(shipment.order_id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, `/app/store/orders/${encodeURIComponent(String(req.body.order_id || ''))}`);
  }
});

router.post('/shipments/:id/status', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.orders')) return denied(res);
    const shipment = shipping.setShipmentStatus({
      tenantId: req.tenant.id,
      shipmentId: req.params.id,
      status: String(req.body.status || ''),
      note: req.body.note,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, 'اتحدثت حالة الشحنة والطلب مع بعض.', 'Shipment and order status updated together.') });
    return res.redirect(303, `/app/store/orders/${encodeURIComponent(shipment.order_id)}`);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, '/ship');
  }
});

router.use(require('./shippingDashboard'));
router.use(require('./shippingReturns'));

module.exports = router;
