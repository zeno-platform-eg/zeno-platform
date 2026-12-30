'use strict';
/**
 * ZENO Store endpoints (Phase 4). Registered from src/api/endpoints.js so the
 * router and the OpenAPI document stay generated from one table.
 */
module.exports = function registerStoreEndpoints({ def, ApiError, store, security, notifications, audit, config }) {
  const list = (result) => ({ data: result.rows, meta: { total: result.total, page: result.page, pages: result.pages } });

  // ── Tenant administration ────────────────────────────────────────────────
  def({
    method: 'GET',
    path: '/tenant/store',
    tags: ['store'],
    summary: 'Store settings, categories and headline stats',
    auth: 'tenant',
    permission: 'app.store.view',
    handler: (ctx) => ({
      status: 200,
      body: (() => {
        // One read of the shop row, not two: ensureStore reads it, and asking
        // twice was a second query for the same row on every dashboard load.
        const shop = store.ensureStore(ctx.tenant.id);
        return {
        settings: shop,
        identity: store.identityOf(shop, config),
        categories: store.listCategories(ctx.tenant.id),
        stats: store.storeStats(ctx.tenant.id),
        // The dashboard's recent list, and the only thing a Seller-only tenant
        // sees on its home screen: what came in, not storefront numbers.
        recentOrders: store.listOrders(ctx.tenant.id, { perPage: 5 }).rows
        };
      })()
    })
  });

  def({
    method: 'PUT',
    path: '/tenant/store/settings',
    tags: ['store'],
    summary: 'Update store settings, address, shipping and policies',
    auth: 'tenant',
    permission: 'app.store.settings',
    csrf: true,
    idempotent: true,
    body: { store_name: 'string', slug: 'string', shipping_fee: 'number', is_published: 'boolean', logo_url: 'string', cover_url: 'string' },
    handler: (ctx) => {
      try {
        return { status: 200, body: { settings: store.updateSettings({ tenantId: ctx.tenant.id, data: ctx.body, actor: ctx.user, req: ctx.req }) } };
      } catch (err) {
        throw new ApiError(409, 'settings_failed', err.message, 'تعذر حفظ إعدادات المتجر');
      }
    }
  });

  def({
    method: 'PUT',
    path: '/tenant/store/identity',
    tags: ['store'],
    summary: 'Store identity: font, homepage sections, featured products, announcement bar, custom domain',
    auth: 'tenant',
    permission: 'app.store.settings',
    csrf: true,
    idempotent: true,
    body: {
      theme_font: 'string',
      home_sections: 'array',
      featured_product_ids: 'array',
      announce_text: 'string',
      announce_link: 'string',
      announce_enabled: 'boolean',
      custom_domain: 'string'
    },
    handler: (ctx) => {
      try {
        const settings = store.updateIdentity({ tenantId: ctx.tenant.id, data: ctx.body, req: ctx.req });
        return { status: 200, body: { settings, identity: store.identityOf(settings, config) } };
      } catch (err) {
        throw new ApiError(409, 'identity_failed', err.message, 'تعذر حفظ إعدادات الهوية');
      }
    }
  });

  def({
    method: 'POST',
    path: '/tenant/store/domain/verify',
    tags: ['store'],
    summary: 'Run the DNS check for the store custom domain',
    auth: 'tenant',
    permission: 'app.store.settings',
    csrf: true,
    handler: async (ctx) => {
      try {
        const result = await store.verifyDomain({ tenantId: ctx.tenant.id, req: ctx.req });
        return {
          status: 200,
          body: { verification: result, identity: store.identityOf(store.ensureStore(ctx.tenant.id), config) }
        };
      } catch (err) {
        throw new ApiError(409, 'domain_check_failed', err.message, 'تعذر فحص الدومين');
      }
    }
  });

  def({
    method: 'GET',
    path: '/tenant/store/wallet',
    tags: ['store'],
    summary: 'The books: income statement, balance sheet, cash flow and trial balance',
    auth: 'tenant',
    permission: 'app.store.view',
    query: ['from', 'to'],
    handler: (ctx) => {
      const range = { from: String(ctx.query.from || ''), to: String(ctx.query.to || '') };
      const statements = require('../services/statements');
      const ledger = require('../services/ledger');
      return {
        status: 200,
        body: {
          summary: statements.summary(ctx.tenant.id, range),
          income: statements.incomeStatement(ctx.tenant.id, range),
          sheet: statements.balanceSheet(ctx.tenant.id, { asOf: range.to }),
          flow: statements.cashFlow(ctx.tenant.id, range),
          trial: ledger.trialBalance(ctx.tenant.id, { from: range.from, to: range.to }),
          range
        }
      };
    }
  });

  def({
    method: 'GET',
    path: '/tenant/store/reports',
    tags: ['store'],
    summary: 'Sales, profit and stock over a period',
    auth: 'tenant',
    permission: 'app.store.view',
    query: ['from', 'to'],
    handler: (ctx) => {
      const range = { from: String(ctx.query.from || ''), to: String(ctx.query.to || '') };
      return {
        status: 200,
        body: { sales: store.salesReport(ctx.tenant.id, range), stock: store.stockReport(ctx.tenant.id, range), range }
      };
    }
  });

  def({
    method: 'GET',
    path: '/tenant/store/returns',
    tags: ['store'],
    summary: 'Returns against store orders, with what each one was refunded',
    auth: 'tenant',
    permission: 'app.store.orders',
    handler: (ctx) => ({ status: 200, body: { data: require('../services/returns').list(ctx.tenant.id) } })
  });

  def({
    method: 'GET',
    path: '/tenant/store/customers',
    tags: ['store'],
    summary: 'The merchant customers, with their live order count and what they have spent',
    auth: 'tenant',
    permission: 'app.store.view',
    query: ['q'],
    handler: (ctx) => {
      const result = store.listCustomers(ctx.tenant.id, { q: String(ctx.query.q || ''), perPage: 100 });
      return { status: 200, body: { data: result.rows, summary: store.customersSummary(ctx.tenant.id), meta: { total: result.total } } };
    }
  });

  def({
    method: 'GET',
    path: '/tenant/store/products',
    tags: ['store'],
    summary: 'Product list with search, category and status filters',
    auth: 'tenant',
    permission: 'app.store.view',
    query: ['q', 'category', 'status', 'page', 'per_page'],
    handler: (ctx) => ({
      status: 200,
      body: list(
        store.listProducts(ctx.tenant.id, {
          q: String(ctx.query.q || ''),
          categoryId: String(ctx.query.category || ''),
          status: String(ctx.query.status || 'all'),
          page: Math.max(1, Number(ctx.query.page || 1)),
          perPage: Math.min(100, Number(ctx.query.per_page || 20))
        })
      )
    })
  });

  def({
    method: 'GET',
    path: '/tenant/store/products/:id',
    tags: ['store'],
    summary: 'One product with variants and reviews',
    auth: 'tenant',
    permission: 'app.store.view',
    handler: (ctx) => {
      const product = store.getProduct(ctx.tenant.id, ctx.params.id);
      if (!product) throw new ApiError(404, 'not_found', 'Product not found', 'المنتج مش موجود');
      return { status: 200, body: { product } };
    }
  });

  def({
    method: 'POST',
    path: '/tenant/store/products',
    tags: ['store'],
    summary: 'Create a product',
    auth: 'tenant',
    permission: 'app.store.products',
    csrf: true,
    idempotent: true,
    body: { name: 'string', price: 'number', cost: 'number', stock: 'number', category_id: 'string', sku: 'string', image_url: 'string' },
    handler: (ctx) => {
      try {
        require('../core/rbac').assertAction(ctx.req, 'app.store.products.create');
        return { status: 201, body: { product: store.saveProduct({ tenantId: ctx.tenant.id, data: ctx.body, actor: ctx.user, req: ctx.req }) } };
      } catch (err) {
        throw new ApiError(422, 'product_failed', err.message, 'تعذر حفظ المنتج');
      }
    }
  });

  def({
    method: 'POST',
    path: '/tenant/store/products/:id',
    tags: ['store'],
    summary: 'Update a product',
    auth: 'tenant',
    permission: 'app.store.products',
    csrf: true,
    idempotent: true,
    body: { name: 'string', price: 'number', stock: 'number' },
    handler: (ctx) => {
      try {
        require('../core/rbac').assertAction(ctx.req, 'app.store.products.edit');
        return { status: 200, body: { product: store.saveProduct({ tenantId: ctx.tenant.id, productId: ctx.params.id, data: ctx.body, actor: ctx.user, req: ctx.req }) } };
      } catch (err) {
        throw new ApiError(422, 'product_failed', err.message, 'تعذر حفظ المنتج');
      }
    }
  });

  def({
    method: 'DELETE',
    path: '/tenant/store/products/:id',
    tags: ['store'],
    summary: 'Delete a product',
    auth: 'tenant',
    permission: 'app.store.products',
    csrf: true,
    handler: (ctx) => {
      try {
        require('../core/rbac').assertAction(ctx.req, 'app.store.products.delete');
        store.deleteProduct({ tenantId: ctx.tenant.id, productId: ctx.params.id, req: ctx.req });
        return { status: 200, body: { ok: true } };
      } catch (err) {
        throw new ApiError(409, 'delete_failed', err.message, 'تعذر حذف المنتج');
      }
    }
  });

  def({
    method: 'POST',
    path: '/tenant/store/categories',
    tags: ['store'],
    summary: 'Create a category',
    auth: 'tenant',
    permission: 'app.store.products',
    csrf: true,
    idempotent: true,
    body: { name: 'string' },
    handler: (ctx) => {
      try {
        return { status: 201, body: { category: store.createCategory({ tenantId: ctx.tenant.id, name: ctx.body.name, actor: ctx.user, req: ctx.req }) } };
      } catch (err) {
        throw new ApiError(422, 'category_failed', err.message, 'تعذر حفظ التصنيف');
      }
    }
  });

  def({
    method: 'DELETE',
    path: '/tenant/store/categories/:id',
    tags: ['store'],
    summary: 'Delete a category',
    auth: 'tenant',
    permission: 'app.store.products',
    csrf: true,
    handler: (ctx) => {
      try {
        store.deleteCategory({ tenantId: ctx.tenant.id, categoryId: ctx.params.id, req: ctx.req });
        return { status: 200, body: { ok: true } };
      } catch (err) {
        // A refusal the merchant can act on is shown in his own words; anything
        // else stays behind a plain sentence rather than an English stack line.
        const arabic = /[\u0600-\u06FF]/.test(String(err.message || ''));
        throw new ApiError(409, 'delete_failed', err.message, arabic ? err.message : 'تعذر حذف التصنيف');
      }
    }
  });

  def({
    method: 'GET',
    path: '/tenant/store/orders',
    tags: ['store'],
    summary: 'Order list with status, search and date filters',
    auth: 'tenant',
    permission: 'app.store.orders',
    query: ['status', 'q', 'from', 'to', 'page', 'per_page'],
    handler: (ctx) => ({
      status: 200,
      body: list(
        store.listOrders(ctx.tenant.id, {
          status: String(ctx.query.status || 'all'),
          q: String(ctx.query.q || ''),
          from: String(ctx.query.from || ''),
          to: String(ctx.query.to || ''),
          page: Math.max(1, Number(ctx.query.page || 1)),
          perPage: Math.min(100, Number(ctx.query.per_page || 20))
        })
      )
    })
  });

  def({
    method: 'GET',
    path: '/tenant/store/orders/:id',
    tags: ['store'],
    summary: 'One order with items and status history',
    auth: 'tenant',
    permission: 'app.store.orders',
    handler: (ctx) => {
      const order = store.getOrder(ctx.tenant.id, ctx.params.id);
      if (!order) throw new ApiError(404, 'not_found', 'Order not found', 'الطلب مش موجود');
      return { status: 200, body: { order } };
    }
  });

  def({
    method: 'POST',
    path: '/tenant/store/orders/:id/status',
    tags: ['store'],
    summary: 'Move an order to a new status (cancelling returns the stock)',
    auth: 'tenant',
    permission: 'app.store.orders',
    csrf: true,
    idempotent: true,
    body: { status: 'new | confirmed | preparing | shipped | delivered | cancelled', note: 'string' },
    handler: (ctx) => {
      try {
        require('../core/rbac').assertAction(ctx.req, 'app.store.orders.status');
        if (String(ctx.body.status || '') === 'cancelled') {
          require('../core/rbac').assertAction(ctx.req, 'app.store.orders.cancel');
        }
        const order = store.setOrderStatus({ tenantId: ctx.tenant.id, orderId: ctx.params.id, status: String(ctx.body.status || ''), note: ctx.body.note, req: ctx.req });
        notifications.notify({
          userId: ctx.tenant.owner_user_id,
          tenantId: ctx.tenant.id,
          templateKey: 'store.order_status',
          locale: 'ar',
          vars: { number: order.number, status: order.status }
        });
        return { status: 200, body: { order } };
      } catch (err) {
        throw new ApiError(409, 'status_failed', err.message, 'تعذر تحديث حالة الطلب');
      }
    }
  });

  def({
    method: 'GET',
    path: '/tenant/store/coupons',
    tags: ['store'],
    summary: 'Coupons for this store',
    auth: 'tenant',
    permission: 'app.store.view',
    handler: (ctx) => ({ status: 200, body: { data: store.listCoupons(ctx.tenant.id) } })
  });

  def({
    method: 'POST',
    path: '/tenant/store/coupons',
    tags: ['store'],
    summary: 'Create a percentage or fixed coupon',
    auth: 'tenant',
    permission: 'app.store.settings',
    csrf: true,
    idempotent: true,
    body: { code: 'string', kind: 'percent | fixed', value: 'number', min_total: 'number', usage_limit: 'number' },
    handler: (ctx) => {
      try {
        return { status: 201, body: { coupon: store.createCoupon({ tenantId: ctx.tenant.id, data: ctx.body, req: ctx.req }) } };
      } catch (err) {
        throw new ApiError(422, 'coupon_failed', err.message, 'تعذر حفظ الكوبون');
      }
    }
  });

  def({
    method: 'POST',
    path: '/tenant/store/coupons/:id/toggle',
    tags: ['store'],
    summary: 'Enable or disable a coupon',
    auth: 'tenant',
    permission: 'app.store.settings',
    csrf: true,
    idempotent: true,
    body: { is_active: 'boolean' },
    handler: (ctx) => {
      try {
        const isActive = ctx.body.is_active === true || ctx.body.is_active === 'true';
        return { status: 200, body: { coupon: store.toggleCoupon({ tenantId: ctx.tenant.id, couponId: ctx.params.id, isActive, req: ctx.req }) } };
      } catch (err) {
        throw new ApiError(409, 'coupon_failed', err.message, 'تعذر تحديث الكوبون');
      }
    }
  });

  def({
    method: 'GET',
    path: '/tenant/store/customers',
    tags: ['store'],
    summary: 'Store customers with search',
    auth: 'tenant',
    permission: 'app.store.view',
    query: ['q', 'page', 'per_page'],
    handler: (ctx) => ({
      status: 200,
      body: list(
        store.listCustomers(ctx.tenant.id, {
          q: String(ctx.query.q || ''),
          page: Math.max(1, Number(ctx.query.page || 1)),
          perPage: Math.min(100, Number(ctx.query.per_page || 20))
        })
      )
    })
  });

  // ── Public storefront ────────────────────────────────────────────────────
  def({
    method: 'GET',
    path: '/storefront/:slug',
    tags: ['storefront'],
    summary: 'Public storefront: settings, categories and products',
    auth: 'public',
    query: ['q', 'category', 'sort', 'page'],
    handler: (ctx) => {
      const shop = store.storefront(ctx.params.slug);
      if (!shop) throw new ApiError(404, 'store_not_found', 'Store not found', 'المتجر مش موجود');
      return {
        status: 200,
        body: {
          store: {
            name: shop.store_name,
            slug: shop.slug,
            // The shop's own address is /s/<store slug>; the door into the
            // client's system is his tenant address, which is a different slug.
            tenant_slug: shop.tenant_slug,
            tagline: shop.tagline,
            about: shop.about,
            theme_primary: shop.theme_primary,
            theme_accent: shop.theme_accent,
            shipping_fee: shop.shipping_fee,
            // The shop's own cash-on-delivery switch. The checkout offers the
            // method only when the shop takes it, and the server refuses a COD
            // order either way.
            cod_enabled: Number(shop.cod_enabled) === 1,
            // Whether the shop prices by zone. When it does there is no single
            // shipping number to print, and the page says the cost is
            // calculated at checkout instead of showing a price it won't charge.
            delivery: shop.delivery || null,
            contact_phone: shop.contact_phone,
            contact_email: shop.contact_email,
            address: shop.address,
            logo_url: shop.logo_url || null,
            cover_url: shop.cover_url || null,
            // The merchant's own look, carried on every shop page so the font
            // and the announcement bar are the same wherever a visitor lands.
            theme_font: shop.theme_font || 'default',
            announce_text: shop.announce_text || null,
            announce_link: shop.announce_link || null,
            announce_enabled: !!shop.announce_enabled
          },
          categories: store.listCategories(shop.tenant_id, { activeOnly: true }),
          // The homepage renders strictly from this list: what the merchant
          // showed, in the order the merchant set.
          identity: {
            font: store.fontFor(shop.theme_font).key,
            sections: store.homeSections(shop),
            announcement: store.announcement(shop)
          },
          featured: store.featuredProducts(shop.tenant_id, shop),
          bestSellers: store.bestSellers(shop.tenant_id),
          newArrivals: store.newArrivals(shop.tenant_id),
          products: store.storefrontProducts(shop, {
            q: String(ctx.query.q || ''),
            categorySlug: String(ctx.query.category || ''),
            sort: String(ctx.query.sort || 'new'),
            page: Math.max(1, Number(ctx.query.page || 1)),
            perPage: 12
          }),
          tenant: { id: shop.tenant_id, name: shop.tenant_name }
        }
      };
    }
  });

  def({
    method: 'GET',
    path: '/storefront/:slug/products/:id',
    tags: ['storefront'],
    summary: 'Public product page data',
    auth: 'public',
    handler: (ctx) => {
      const shop = store.storefront(ctx.params.slug);
      if (!shop) throw new ApiError(404, 'store_not_found', 'Store not found', 'المتجر مش موجود');
      const product = store.storefrontProduct(shop, ctx.params.id);
      if (!product) throw new ApiError(404, 'not_found', 'Product not found', 'المنتج مش موجود');
      return {
        status: 200,
        body: {
          product,
          store: {
            name: shop.store_name,
            slug: shop.slug,
            tenant_slug: shop.tenant_slug,
            theme_primary: shop.theme_primary,
            theme_accent: shop.theme_accent,
            theme_font: shop.theme_font || 'default',
            announce_text: shop.announce_text || null,
            announce_link: shop.announce_link || null,
            announce_enabled: !!shop.announce_enabled
          }
        }
      };
    }
  });

  def({
    method: 'GET',
    path: '/storefront/:slug/cart',
    tags: ['storefront'],
    summary: 'Cart contents for a cart token',
    auth: 'public',
    query: ['token'],
    handler: (ctx) => {
      const shop = store.storefront(ctx.params.slug);
      if (!shop) throw new ApiError(404, 'store_not_found', 'Store not found', 'المتجر مش موجود');
      return { status: 200, body: store.cartContents(shop, String(ctx.query.token || '')) };
    }
  });

  def({
    method: 'POST',
    path: '/storefront/:slug/cart',
    tags: ['storefront'],
    summary: 'Add a product to the cart',
    auth: 'public',
    body: { token: 'string', product_id: 'string', quantity: 'number' },
    handler: (ctx) => {
      const gate = security.limiter.hit(`store-cart:${ctx.req.ip}`, 120, 60_000);
      if (!gate.allowed) throw new ApiError(429, 'rate_limited', 'Too many requests', 'محاولات كتير');
      const shop = store.storefront(ctx.params.slug);
      if (!shop) throw new ApiError(404, 'store_not_found', 'Store not found', 'المتجر مش موجود');
      try {
        return { status: 200, body: store.addToCart(shop, { token: ctx.body.token, productId: String(ctx.body.product_id || ''), quantity: ctx.body.quantity }) };
      } catch (err) {
        throw new ApiError(409, 'cart_failed', err.message, 'تعذر إضافة المنتج');
      }
    }
  });

  def({
    method: 'POST',
    path: '/storefront/:slug/cart/remove',
    tags: ['storefront'],
    summary: 'Remove a product from the cart',
    auth: 'public',
    body: { token: 'string', product_id: 'string' },
    handler: (ctx) => {
      const shop = store.storefront(ctx.params.slug);
      if (!shop) throw new ApiError(404, 'store_not_found', 'Store not found', 'المتجر مش موجود');
      return { status: 200, body: store.removeFromCart(shop, { token: ctx.body.token, productId: String(ctx.body.product_id || '') }) };
    }
  });


  def({
    method: 'POST',
    path: '/storefront/:slug/shipping-quote',
    tags: ['storefront'],
    summary: 'The shipping price for this cart to a city, before the order is placed',
    auth: 'public',
    body: { token: 'string', city: 'string', payment_method: 'string', coupon: 'string' },
    handler: (ctx) => {
      const gate = security.limiter.hit(`store-quote:${ctx.req.ip}`, 240, 60_000);
      if (!gate.allowed) throw new ApiError(429, 'rate_limited', 'Too many requests', 'محاولات كتير');
      const shop = store.storefront(ctx.params.slug);
      if (!shop) throw new ApiError(404, 'store_not_found', 'Store not found', 'المتجر مش موجود');
      const quote = store.shippingQuote(shop, {
        token: ctx.body.token,
        city: String(ctx.body.city || ''),
        paymentMethod: ctx.body.payment_method === 'manual_transfer' ? 'manual_transfer' : 'cod',
        couponCode: ctx.body.coupon || null
      });
      return { status: 200, body: { quote } };
    }
  });

  def({
    method: 'POST',
    path: '/storefront/:slug/checkout',
    tags: ['storefront'],
    summary: 'Place an order from the cart (guest checkout, cash on delivery)',
    auth: 'public',
    body: { token: 'string', name: 'string', phone: 'string', address: 'string', city: 'string', coupon: 'string', payment_method: 'string' },
    handler: (ctx) => {
      const gate = security.limiter.hit(`store-checkout:${ctx.req.ip}`, 20, 60_000);
      if (!gate.allowed) throw new ApiError(429, 'rate_limited', 'Too many requests', 'محاولات كتير');
      const shop = store.storefront(ctx.params.slug);
      if (!shop) throw new ApiError(404, 'store_not_found', 'Store not found', 'المتجر مش موجود');
      try {
        const order = store.checkout(shop, { token: ctx.body.token, customer: ctx.body, couponCode: ctx.body.coupon });
        return { status: 201, body: { order: { number: order.number, total: order.total, status: order.status } } };
      } catch (err) {
        // The reason the order was refused is what the shopper must read, not a
        // generic failure: an area with no zone says so in its own words.
        throw new ApiError(422, 'checkout_failed', err.message, err.message);
      }
    }
  });

  def({
    method: 'POST',
    path: '/storefront/:slug/reviews',
    tags: ['storefront'],
    summary: 'Submit a product review',
    auth: 'public',
    body: { product_id: 'string', name: 'string', rating: 'number', body: 'string' },
    handler: (ctx) => {
      const shop = store.storefront(ctx.params.slug);
      if (!shop) throw new ApiError(404, 'store_not_found', 'Store not found', 'المتجر مش موجود');
      try {
        store.addReview(shop, { productId: String(ctx.body.product_id || ''), name: ctx.body.name, rating: ctx.body.rating, body: ctx.body.body });
        return { status: 201, body: { ok: true } };
      } catch (err) {
        throw new ApiError(422, 'review_failed', err.message, 'تعذر إضافة التقييم');
      }
    }
  });
};
