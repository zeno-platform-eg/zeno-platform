'use strict';
/** Store administration routes, mounted inside the tenant workspace at /app/store. */
const express = require('express');
const api = require('../core/internalApi');
const http = require('../core/http');
const views = require('../views/storeAdmin');
const printViews = require('../views/print');
const appViews = require('../views/app');
const errorView = require('../views/error');
const page = require('./pageContext');
const storeService = require('../services/store');
const carriers = require('../services/carriers');
const rbac = require('../core/rbac');
const shippingService = require('../services/shipping');
const shipHandoff = require('../services/shipHandoff');
const { t, bi } = require('../core/i18n');

const router = express.Router();

function render(ctx, req, res, { title, active = 'store', body, actions = '', extraCss = [] }) {
  return res.type('html').send(
    appViews.page(ctx, { title, active, body, subtitle: title, actions, extraCss })
  );
}

async function callPage(req, res, apiCall) {
  const result = await apiCall();
  if (result.status === 403) {
    errorView.send(res, 403, {
      titleAr: 'مش مسموح',
      titleEn: 'Not allowed',
      messageAr: 'الحساب ده مش عنده صلاحية لإدارة المتجر.',
      messageEn: 'This account cannot manage the store.'
    });
    return null;
  }
  return result;
}

router.post('/products/:id/images/:imageId/delete', async (req, res, next) => {
  try {
    if (!rbac.can(req, 'app.store.products')) {
      return errorView.send(res, 403, {
        titleAr: 'مش مسموح',
        titleEn: 'Not allowed',
        messageAr: 'الحساب ده مش عنده صلاحية تعديل المنتجات.',
        messageEn: 'This account cannot edit products.'
      });
    }
    storeService.removeProductImage({
      tenantId: req.tenant.id,
      productId: req.params.id,
      imageId: req.params.imageId,
      actor: req.user,
      req
    });
    return res.redirect(303, `/app/store/products/${encodeURIComponent(req.params.id)}`);
  } catch (err) {
    return next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store'));
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, result.status, {
        titleAr: 'تعذر تحميل المتجر',
        titleEn: 'Could not load the store',
        messageAr: (result.body.error && result.body.error.message_ar) || 'تعذر تحميل المتجر',
        messageEn: (result.body.error && result.body.error.message) || 'Could not load the store'
      });
    }
    const ctx = await page.ctxFor(req);
    render(ctx, req, res, {
      title: bi(req.locale, 'المتجر', 'Store'),
      body: views.overview(ctx, {
        settings: result.body.settings,
        stats: result.body.stats,
        categories: result.body.categories,
        storeUrl: `/s/${result.body.settings.slug}`
      })
    });
  } catch (err) {
    next(err);
  }
});

router.get('/products', async (req, res, next) => {
  try {
    const q = String(req.query.q || '');
    const category = String(req.query.category || '');
    const status = String(req.query.status || 'all');
    const pageNum = Math.max(1, Number(req.query.page || 1));
    const [list, storeRes, savedRes] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/tenant/store/products', { query: { q, category, status, page: pageNum, per_page: 20 } })),
      api.get(req, '/api/v1/tenant/store'),
      api.get(req, '/api/v1/filters', { query: { resource: 'store_products' } })
    ]);
    if (!list) return;
    const ctx = await page.ctxFor(req);
    render(ctx, req, res, {
      title: bi(req.locale, 'المنتجات', 'Products'),
      active: 'products',
      body: views.productsPage(ctx, {
        rows: list.body.data,
        meta: list.body.meta,
        categories: storeRes.body.categories,
        filters: { q, category, status },
        saved: savedRes.status === 200 ? savedRes.body.data : []
      })
    });
  } catch (err) {
    next(err);
  }
});

router.get('/products/new', async (req, res, next) => {
  try {
    const storeRes = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store'));
    if (!storeRes) return;
    const ctx = await page.ctxFor(req);
    render(ctx, req, res, {
      title: bi(req.locale, 'منتج جديد', 'New product'),
      body: views.productForm(ctx, { product: null, categories: storeRes.body.categories })
    });
  } catch (err) {
    next(err);
  }
});

router.post('/ai-wizard', async (req, res, next) => {
  try {
    const ai = require('../services/ai');
    const entitlements = require('../services/entitlements');
    const storeRes = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store'));
    if (!storeRes) return;
    const ctx = await page.ctxFor(req);
    const typed = req.body || {};
    const name = String(typed.name || '').trim();
    const cost = String(typed.cost || '').trim();
    const category = String(typed.category || '').trim();
    const answer = { name, cost, category, description: '', prices: [], note: '', notice: '' };

    // AI is a plan feature: the refusal names the plan instead of failing quietly.
    const rule = entitlements.rule(req.tenant.id, 'ai');
    if (rule && !rule.enabled) {
      answer.notice = bi(req.locale,
        `مساعد الذكاء الاصطناعي مش متاح في باقة ${rule.planName || ''}. ارقى الباقة عشان تستخدمه.`,
        `The AI assistant is not part of the ${rule.planName || 'current'} plan. Upgrade to use it.`);
    } else if (!name) {
      answer.notice = bi(req.locale, 'اكتب اسم المنتج الأول عشان أقدر أساعدك.', 'Write the product name first.');
    } else if (!ai.available()) {
      answer.notice = bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش حاجة اتكتبت.', 'No Gemini key is stored, so nothing was written.');
    } else {
      try {
        const out = await ai.describeAndPrice({
          name,
          cost: cost ? Number(cost) : null,
          category,
          storeName: (storeRes.body && storeRes.body.name) || '',
          locale: req.locale === 'en' ? 'en' : 'ar'
        });
        answer.description = out.description;
        answer.prices = out.prices;
        answer.note = out.note;
        answer.notice = bi(req.locale, 'الوصف والأسعار من الذكاء الاصطناعي. راجعهم قبل ما تحفظ.', 'The description and prices came from AI. Review them before saving.');
      } catch (err) {
        console.error('[ai-wizard]', err.code || '', err.message);
        answer.notice = err.code === 'NO_GEMINI_KEY'
          ? bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش حاجة اتكتبت.', 'No Gemini key is stored, so nothing was written.')
          : bi(req.locale, 'تعذّر الحصول على رد من Gemini. جرّب تاني.', 'Gemini did not answer. Try again.');
      }
    }

    return res.type('html').send(appViews.storeSimplePanel(ctx, {
      store: storeRes.body,
      tenant: (await api.get(req, '/api/v1/tenant')).body.tenant,
      branding: (await api.get(req, '/api/v1/tenant')).body.branding,
      subscription: (await api.get(req, '/api/v1/tenant')).body.subscription,
      ai: answer
    }));
  } catch (err) {
    next(err);
  }
});

router.post('/products/ai-description', async (req, res, next) => {
  try {
    const ai = require('../services/ai');
    const storeRes = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store'));
    if (!storeRes) return;
    const ctx = await page.ctxFor(req);
    const typed = req.body || {};
    let description = typed.description || '';
    let notice = '';
    if (!String(typed.name || '').trim()) {
      notice = bi(req.locale, 'اكتب اسم المنتج الأول عشان أقدر أكتب وصف.', 'Write the product name first, then I can write a description.');
    } else if (!ai.available()) {
      notice = bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش وصف اتكتب.', 'No Gemini key is stored, so nothing was written.');
    } else {
      try {
        const answer = await ai.describeProduct({
          name: String(typed.name),
          storeName: (storeRes.body && storeRes.body.name) || '',
          locale: req.locale === 'en' ? 'en' : 'ar'
        });
        description = answer.text;
        notice = bi(req.locale, 'الوصف ده مكتوب بالذكاء الاصطناعي. راجعه قبل الحفظ.', 'This description was written by AI. Read it before saving.');
      } catch (err) {
        notice = err.code === 'NO_GEMINI_KEY'
          ? bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش وصف اتكتب.', 'No Gemini key is stored, so nothing was written.')
          : bi(req.locale, 'تعذّر الحصول على رد من Gemini. جرّب تاني.', 'Gemini did not answer. Try again.');
      }
    }
    // The page reads its flash from the context, so the note rides along with
    // the same render that carries the written description back into the form.
    render(ctx, req, res, {
      title: bi(req.locale, 'منتج جديد', 'New product'),
      body: views.productForm(ctx, {
        product: Object.assign({}, typed, { description }),
        categories: storeRes.body.categories,
        notice
      })
    });
  } catch (err) {
    next(err);
  }
});

router.post('/products', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/store/products', req.body));
    if (!result) return;
    if (result.status === 201) {
      http.setFlash(res, { type: 'ok', message: t(req.locale, 'flash.saved') });
      return res.redirect(303, '/app/store/products');
    }
    const storeRes = await api.get(req, '/api/v1/tenant/store');
    const ctx = await page.ctxFor(req);
    return res.status(422).type('html').send(
      appViews.page(ctx, {
        title: bi(req.locale, 'منتج جديد', 'New product'),
        active: 'store',
        body: views.productForm(ctx, {
          product: req.body,
          categories: storeRes.body.categories,
          error: (result.body.error && result.body.error.message_ar) || 'تعذر حفظ المنتج'
        })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/products/:id', async (req, res, next) => {
  try {
    const [productRes, storeRes] = await Promise.all([
      callPage(req, res, () => api.get(req, `/api/v1/tenant/store/products/${encodeURIComponent(req.params.id)}`)),
      api.get(req, '/api/v1/tenant/store')
    ]);
    if (!productRes) return;
    if (productRes.status !== 200) {
      return errorView.send(res, 404, { titleAr: 'المنتج مش موجود', titleEn: 'Product not found', messageAr: 'المنتج مش موجود.', messageEn: 'That product does not exist.' });
    }
    const ctx = await page.ctxFor(req);
    render(ctx, req, res, {
      title: productRes.body.product.name,
      body: views.productForm(ctx, { product: productRes.body.product, categories: storeRes.body.categories })
    });
  } catch (err) {
    next(err);
  }
});

router.post('/products/:id', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, `/api/v1/tenant/store/products/${encodeURIComponent(req.params.id)}`, req.body));
    if (!result) return;
    if (result.status === 200) {
      http.setFlash(res, { type: 'ok', message: t(req.locale, 'flash.saved') });
      return res.redirect(303, '/app/store/products');
    }
    const storeRes = await api.get(req, '/api/v1/tenant/store');
    const ctx = await page.ctxFor(req);
    return res.status(422).type('html').send(
      appViews.page(ctx, {
        title: bi(req.locale, 'تعديل منتج', 'Edit product'),
        active: 'store',
        body: views.productForm(ctx, {
          product: { ...req.body, id: req.params.id },
          categories: storeRes.body.categories,
          error: (result.body.error && result.body.error.message_ar) || 'تعذر حفظ المنتج'
        })
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/products/:id/delete', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.call(req, 'DELETE', `/api/v1/tenant/store/products/${encodeURIComponent(req.params.id)}`));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? bi(req.locale, 'تم حذف المنتج.', 'Product deleted.') : 'تعذر حذف المنتج'
    });
    res.redirect(303, '/app/store/products');
  } catch (err) {
    next(err);
  }
});

router.post('/categories', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/store/categories', { name: req.body.name }));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? bi(req.locale, 'تمت إضافة التصنيف.', 'Category added.') : (result.body.error && result.body.error.message_ar) || 'تعذر حفظ التصنيف'
    });
    res.redirect(303, '/app/store');
  } catch (err) {
    next(err);
  }
});

router.get('/orders', async (req, res, next) => {
  try {
    const status = String(req.query.status || 'all');
    const q = String(req.query.q || '');
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    const pageNum = Math.max(1, Number(req.query.page || 1));
    const [list, savedRes] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/tenant/store/orders', { query: { status, q, from, to, page: pageNum, per_page: 20 } })),
      api.get(req, '/api/v1/filters', { query: { resource: 'store_orders' } })
    ]);
    if (!list) return;
    const ctx = await page.ctxFor(req);
    render(ctx, req, res, {
      title: bi(req.locale, 'الطلبات', 'Orders'),
      active: 'orders',
      body: views.ordersPage(ctx, {
        rows: list.body.data,
        meta: list.body.meta,
        filters: { status, q, from, to },
        saved: savedRes.status === 200 ? savedRes.body.data : []
      })
    });
  } catch (err) {
    next(err);
  }
});

router.get('/orders/:id/print', async (req, res, next) => {
  try {
    const [result, storeRes] = await Promise.all([
      callPage(req, res, () => api.get(req, `/api/v1/tenant/store/orders/${encodeURIComponent(req.params.id)}`)),
      api.get(req, '/api/v1/tenant/store')
    ]);
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, 404, { titleAr: 'الطلب مش موجود', titleEn: 'Order not found', messageAr: 'الطلب مش موجود.', messageEn: 'That order does not exist.' });
    }
    return res.type('html').send(
      printViews.invoiceA4({ locale: req.locale, store: storeRes.body.settings, branding: require('../services/tenants').branding(req.tenant.id), tenantId: req.tenant.id, order: result.body.order })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/orders/:id/receipt', async (req, res, next) => {
  try {
    const [result, storeRes] = await Promise.all([
      callPage(req, res, () => api.get(req, `/api/v1/tenant/store/orders/${encodeURIComponent(req.params.id)}`)),
      api.get(req, '/api/v1/tenant/store')
    ]);
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, 404, { titleAr: 'الطلب مش موجود', titleEn: 'Order not found', messageAr: 'الطلب مش موجود.', messageEn: 'That order does not exist.' });
    }
    return res.type('html').send(
      printViews.receipt80({ locale: req.locale, store: storeRes.body.settings, branding: require('../services/tenants').branding(req.tenant.id), tenantId: req.tenant.id, order: result.body.order })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/orders/:id', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, `/api/v1/tenant/store/orders/${encodeURIComponent(req.params.id)}`));
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, 404, { titleAr: 'الطلب مش موجود', titleEn: 'Order not found', messageAr: 'الطلب مش موجود.', messageEn: 'That order does not exist.' });
    }
    const ctx = await page.ctxFor(req);
    render(ctx, req, res, {
      title: result.body.order.number,
      active: 'orders',
      body: views.orderDetail(ctx, {
        order: result.body.order,
        shipments: shippingService.orderShipments(req.tenant.id, result.body.order.id),
        carriers: carriers.listConnections(req.tenant.id),
        handoffs: shipHandoff.forOrder(req.tenant.id, result.body.order.id),
        shipCompanies: shipHandoff.companies()
      }) + views.replyPanel(ctx, { order: result.body.order })
    });
  } catch (err) {
    next(err);
  }
});

/**
 * The merchant hands the parcel to a shipping company.
 *
 * The parcel is written in his own database first, then one handoff row on the
 * platform database says it is on its way. The shipping company's desk reads
 * that row and takes the parcel into its own database; until it does, the order
 * says «في انتظار الشركة» and nothing claims it was delivered.
 */
router.post('/orders/:id/handoff', async (req, res, next) => {
  const back = `/app/store/orders/${encodeURIComponent(req.params.id)}`;
  try {
    const identity = await page.me(req);
    if (!page.can(identity, 'app.store.orders')) {
      return errorView.send(res, 403, { titleAr: 'مش مسموح', titleEn: 'Not allowed', messageAr: 'مش من حقك تسلّم شحنة على الطلب ده.', messageEn: 'You cannot hand a parcel off on this order.' });
    }
    const shipTenantId = String(req.body.ship_tenant_id || '');
    if (!shipTenantId) throw new Error('اختار شركة الشحن');
    const made = shipHandoff.send({
      merchantTenantId: req.tenant.id,
      shipTenantId,
      orderId: req.params.id,
      data: req.body,
      req
    });
    http.setFlash(res, {
      type: 'ok',
      message: bi(req.locale, 'الشحنة اتسلّمت لشركة الشحن، وهتظهر عندهم في الوارد.', 'The parcel is on its way to the shipping company and will appear in their incoming list.')
    });
    return res.redirect(303, back);
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
    return res.redirect(303, back);
  }
});

router.post('/orders/:id/suggest-reply', async (req, res, next) => {
  try {
    const ai = require('../services/ai');
    const result = await callPage(req, res, () => api.get(req, `/api/v1/tenant/store/orders/${encodeURIComponent(req.params.id)}`));
    if (!result) return;
    if (result.status !== 200) {
      return errorView.send(res, 404, { titleAr: 'الطلب مش موجود', titleEn: 'Order not found', messageAr: 'الطلب مش موجود.', messageEn: 'That order does not exist.' });
    }
    const ctx = await page.ctxFor(req);
    const order = result.body.order;
    const message = String(req.body.message || '');
    let replyText = '';
    let replyError = '';
    if (!message.trim()) {
      replyError = bi(req.locale, 'اكتب رسالة العميل الأول.', "Write the customer's message first.");
    } else if (!ai.available()) {
      replyError = bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش رد اتكتب.', 'No Gemini key is stored, so nothing was written.');
    } else {
      try {
        const answer = await ai.suggestReply({
          message,
          order: { number: order.number, status: order.status, total: order.total, currency: order.currency },
          locale: req.locale === 'en' ? 'en' : 'ar'
        });
        replyText = answer.text;
      } catch (err) {
        replyError = err.code === 'NO_GEMINI_KEY'
          ? bi(req.locale, 'مفيش مفتاح Gemini متخزّن، فمفيش رد اتكتب.', 'No Gemini key is stored, so nothing was written.')
          : bi(req.locale, 'تعذّر الحصول على رد من Gemini. جرّب تاني.', 'Gemini did not answer. Try again.');
      }
    }
    render(ctx, req, res, {
      title: order.number,
      active: 'orders',
      body: views.orderDetail(ctx, { order, shipments: shippingService.orderShipments(req.tenant.id, order.id) })
        + views.replyPanel(ctx, { order, replyText, replyError, message })
    });
  } catch (err) {
    next(err);
  }
});

router.post('/orders/:id/status', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenant/store/orders/${encodeURIComponent(req.params.id)}/status`, { status: req.body.status, note: req.body.note })
    );
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? bi(req.locale, 'تم تحديث حالة الطلب.', 'Order status updated.') : (result.body.error && result.body.error.message_ar) || 'تعذر التحديث'
    });
    res.redirect(303, `/app/store/orders/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.get('/coupons', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store/coupons'));
    if (!result) return;
    const ctx = await page.ctxFor(req);
    render(ctx, req, res, { title: bi(req.locale, 'الكوبونات', 'Coupons'), active: 'coupons', body: views.couponsPage(ctx, { rows: result.body.data }) });
  } catch (err) {
    next(err);
  }
});

router.post('/coupons', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/store/coupons', req.body));
    if (!result) return;
    http.setFlash(res, {
      type: result.status < 400 ? 'ok' : 'error',
      message: result.status < 400 ? bi(req.locale, 'تم إنشاء الكوبون.', 'Coupon created.') : (result.body.error && result.body.error.message_ar) || 'تعذر إنشاء الكوبون'
    });
    res.redirect(303, '/app/store/coupons');
  } catch (err) {
    next(err);
  }
});

router.post('/coupons/:id/toggle', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () =>
      api.post(req, `/api/v1/tenant/store/coupons/${encodeURIComponent(req.params.id)}/toggle`, { is_active: req.body.is_active })
    );
    if (!result) return;
    http.setFlash(res, { type: result.status < 400 ? 'ok' : 'error', message: result.status < 400 ? t(req.locale, 'flash.saved') : 'تعذر التحديث' });
    res.redirect(303, '/app/store/coupons');
  } catch (err) {
    next(err);
  }
});

/**
 * The identity blocks. Each one posts only its own fields, so saving the font
 * can never wipe the homepage order and vice versa.
 */
async function identityPatch(req, res, patch, flashMessage) {
  const result = await callPage(req, res, () => api.put(req, '/api/v1/tenant/store/identity', patch));
  if (!result) return false;
  http.setFlash(res, {
    type: result.status < 400 ? 'ok' : 'error',
    message:
      result.status < 400
        ? flashMessage || t(req.locale, 'flash.saved')
        : (result.body && result.body.error && result.body.error.message_ar) || 'تعذر الحفظ'
  });
  return result.status < 400;
}

router.post('/settings/identity', async (req, res, next) => {
  try {
    const patch = {};
    if (req.body.theme_font !== undefined) patch.theme_font = req.body.theme_font;
    if (req.body.announce_text !== undefined) patch.announce_text = req.body.announce_text;
    if (req.body.announce_link !== undefined) patch.announce_link = req.body.announce_link;
    patch.announce_enabled = String(req.body.announce_enabled) === '1' || req.body.announce_enabled === true;
    if (req.body.custom_domain !== undefined) patch.custom_domain = req.body.custom_domain;
    // Only the fields this form actually carried: a font form must not reset
    // the announcement switch it never showed.
    if (req.body.announce_text === undefined && req.body.announce_link === undefined) delete patch.announce_enabled;
    await identityPatch(req, res, patch);
    return res.redirect(303, '/app/store/settings');
  } catch (err) {
    next(err);
  }
});

router.post('/settings/sections', async (req, res, next) => {
  try {
    const current = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store'));
    if (!current) return undefined;
    const sections = (current.body.identity && current.body.identity.sections) || [];
    const key = String(req.body.key || '');
    const op = String(req.body.op || '');
    const index = sections.findIndex((s) => s.key === key);
    if (index === -1) {
      http.setFlash(res, { type: 'error', message: 'القسم مش موجود' });
      return res.redirect(303, '/app/store/settings');
    }
    if (op === 'up' && index > 0) {
      [sections[index - 1], sections[index]] = [sections[index], sections[index - 1]];
    } else if (op === 'down' && index < sections.length - 1) {
      [sections[index + 1], sections[index]] = [sections[index], sections[index + 1]];
    } else if (op === 'toggle') {
      sections[index] = { key: sections[index].key, visible: !sections[index].visible };
    }
    await identityPatch(req, res, { home_sections: sections });
    return res.redirect(303, '/app/store/settings');
  } catch (err) {
    next(err);
  }
});

router.post('/settings/featured', async (req, res, next) => {
  try {
    const current = await callPage(req, res, () => api.get(req, '/api/v1/tenant/store'));
    if (!current) return undefined;
    const ids = [...((current.body.identity && current.body.identity.featured) || [])];
    const op = String(req.body.op || '');
    const productId = String(req.body.product_id || '');
    if (op === 'add' && productId && !ids.includes(productId)) ids.push(productId);
    if (op === 'remove') {
      const at = ids.indexOf(productId);
      if (at !== -1) ids.splice(at, 1);
    }
    if (op === 'up' || op === 'down') {
      const at = ids.indexOf(productId);
      const to = op === 'up' ? at - 1 : at + 1;
      if (at !== -1 && to >= 0 && to < ids.length) {
        [ids[at], ids[to]] = [ids[to], ids[at]];
      }
    }
    if (op === 'clear') ids.length = 0;
    await identityPatch(req, res, { featured_product_ids: ids });
    return res.redirect(303, '/app/store/settings#featured');
  } catch (err) {
    next(err);
  }
});

router.post('/settings/domain/verify', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.post(req, '/api/v1/tenant/store/domain/verify', {}));
    if (!result) return undefined;
    const status = result.body && result.body.verification ? result.body.verification.status : '';
    const messages = {
      verified: 'الدومين اتأكد: سجل DNS مطابق.',
      pending: 'لسه مستني: سجل DNS مش موجود أو مش مطابق.',
      failed: 'فحص الـ DNS فشل. راجع السجل وجرب تاني.'
    };
    http.setFlash(res, {
      type: status === 'verified' ? 'ok' : status === 'failed' ? 'error' : 'warn',
      message: result.status < 400 ? messages[status] || 'تم الفحص' : 'تعذر فحص الدومين'
    });
    return res.redirect(303, '/app/store/settings#domain');
  } catch (err) {
    next(err);
  }
});

// ── The merchant's own carrier account ─────────────────────────────────────
// The key belongs to this tenant, is encrypted at rest, never comes back to the
// browser and never reaches a log. Only a real call to the carrier turns the
// card from "key saved" to "connected".
router.post('/carriers/:code', async (req, res, next) => {
  try {
    const identity = await page.me(req);
    if (!page.can(identity, 'app.store.settings')) {
      return errorView.send(res, 403, { titleAr: 'مش مسموح', titleEn: 'Not allowed', messageAr: 'مش من حقك تعدل إعدادات المتجر.', messageEn: 'You cannot change the store settings.' });
    }
    const saved = carriers.saveConnection({
      tenantId: req.tenant.id,
      carrier: String(req.params.code || ''),
      apiKey: req.body.api_key,
      environment: req.body.environment,
      zoneId: req.body.zone_id,
      packageSize: req.body.package_size,
      actor: identity && identity.user ? identity.user.id : null,
      req
    });
    // A new environment is a new question for the carrier: the stored key has
    // not been tested there, so the card must not stay green and the merchant is
    // told to test again rather than left to guess.
    const envName = saved.environment === 'staging' ? bi(req.locale, 'بيئة الاختبار', 'the sandbox') : bi(req.locale, 'الإنتاج', 'production');
    http.setFlash(res, {
      type: 'ok',
      message: saved.environment_changed
        ? bi(req.locale, `اتغيرت البيئة لـ${envName}. المفتاح المحفوظ لازم يتختبر تاني عليها، والربط مش هيتحسب متصل غير لما الاختبار ينجح.`, `The environment changed to ${envName}. The saved key must be tested on it again; the connection does not count as connected until that test succeeds.`)
        : bi(req.locale, 'اتحفظ المفتاح. اضغط «اختبر الربط» عشان الشركة نفسها تأكده.', 'The key is saved. Press "Test the connection" so the carrier itself confirms it.')
    });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, '/app/store/settings#carriers');
});

router.post('/carriers/:code/test', async (req, res, next) => {
  try {
    const identity = await page.me(req);
    if (!page.can(identity, 'app.store.settings')) {
      return errorView.send(res, 403, { titleAr: 'مش مسموح', titleEn: 'Not allowed', messageAr: 'مش من حقك تعدل إعدادات المتجر.', messageEn: 'You cannot change the store settings.' });
    }
    const result = await carriers.testConnection({
      tenantId: req.tenant.id,
      carrier: String(req.params.code || ''),
      actor: identity && identity.user ? identity.user.id : null,
      req
    });
    http.setFlash(
      res,
      result.ok
        ? { type: 'ok', message: bi(req.locale, `اتصلنا بالشركة بمفتاحك، والربط شغال (HTTP ${result.http_status}).`, `We called the carrier with your key and the connection works (HTTP ${result.http_status}).`) }
        : {
          type: 'error',
          message: (() => {
            const name = String(req.params.code || '') === 'bosta' ? 'Bosta' : 'ShipBlu';
            const raw = String(result.error || '').trim();
            const code = String(result.http_status || '').trim();
            // The carrier's own sentence when it sent one, the status code when
            // it did not. Never "HTTP 403: HTTP 403".
            const tail = raw && !/^HTTP \d{3}$/i.test(raw) ? raw : '';
            const head = code ? `${name} رفضت المفتاح (${code}).` : `${name} رفضت المفتاح.`;
            return tail ? `${head} ${tail}` : head;
          })()
        }
    );
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, '/app/store/settings#carriers');
});

// A real parcel at the carrier, with the waybill the carrier issues.
router.post('/orders/:id/shipment', async (req, res, next) => {
  const back = `/app/store/orders/${encodeURIComponent(req.params.id)}`;
  try {
    const identity = await page.me(req);
    if (!page.can(identity, 'app.store.orders')) {
      return errorView.send(res, 403, { titleAr: 'مش مسموح', titleEn: 'Not allowed', messageAr: 'مش من حقك تعمل شحنة على الطلب ده.', messageEn: 'You cannot create a shipment on this order.' });
    }
    const shipment = await carriers.createShipment({
      tenantId: req.tenant.id,
      carrier: String(req.body.carrier || ''),
      orderId: req.params.id,
      req
    });
    http.setFlash(res, { type: 'ok', message: bi(req.locale, `اتعملت الشحنة عند ${shipment.carrier_name}، بوليصة ${shipment.tracking_number}`, `The parcel is created at ${shipment.carrier_name}, waybill ${shipment.tracking_number}`) });
  } catch (err) {
    http.setFlash(res, { type: 'error', message: err.message });
  }
  return res.redirect(303, back);
});

router.get('/settings', async (req, res, next) => {
  try {
    const pq = String(req.query.pq || '').slice(0, 80);
    const [result, search] = await Promise.all([
      callPage(req, res, () => api.get(req, '/api/v1/tenant/store')),
      // The featured picker searches the merchant's own catalogue only.
      pq
        ? callPage(req, res, () => api.get(req, '/api/v1/tenant/store/products', { query: { q: pq, per_page: 8 } }))
        : Promise.resolve({ body: { data: [] } })
    ]);
    if (!result) return;
    const ctx = await page.ctxFor(req);
    render(ctx, req, res, {
      title: bi(req.locale, 'إعدادات المتجر', 'Store settings'),
      active: 'store-settings',
      // The font picker previews real fonts, so this one page loads them.
      extraCss: ['/assets/shop-fonts.css'],
      body: views.settingsPage(ctx, {
        settings: result.body.settings,
        identity: result.body.identity,
        featuredRows: storeService.pickedProducts(req.tenant.id, result.body.settings),
        previewProduct: storeService.previewProduct(req.tenant.id),
        search: (search.body && search.body.data) || [],
        carriers: carriers.listConnections(req.tenant.id),
        pq
      })
    });
  } catch (err) {
    next(err);
  }
});

router.post('/settings', async (req, res, next) => {
  try {
    const result = await callPage(req, res, () => api.put(req, '/api/v1/tenant/store/settings', req.body));
    if (!result) return;
    if (result.status === 200) {
      http.setFlash(res, { type: 'ok', message: t(req.locale, 'flash.saved') });
      return res.redirect(303, '/app/store/settings');
    }
    const storeRes = await api.get(req, '/api/v1/tenant/store');
    const ctx = await page.ctxFor(req);
    return res.status(422).type('html').send(
      appViews.page(ctx, {
        title: bi(req.locale, 'إعدادات المتجر', 'Store settings'),
        active: 'store',
        body: views.settingsPage(ctx, {
          settings: storeRes.body.settings,
          identity: storeRes.body.identity,
          search: [],
          pq: '',
          error: (result.body.error && result.body.error.message_ar) || 'تعذر حفظ الإعدادات'
        })
      })
    );
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
