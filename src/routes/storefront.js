'use strict';
/** Public storefront routes: /s/:slug. Cart is a cookie token, no login needed. */
const express = require('express');
const api = require('../core/internalApi');
const http = require('../core/http');
const views = require('../views/storefront');
const neutral = require('../views/neutral');
const errorView = require('../views/error');
const { bi } = require('../core/i18n');

const router = express.Router();

function cartToken(req, res, slug) {
  const cookies = require('../core/sessions').parseCookies(req.headers.cookie);
  const name = `zeno_cart_${slug}`;
  let token = cookies[name];
  if (!token || token.length < 10) {
    token = require('../core/security').randomToken(18);
    res.append('Set-Cookie', `${name}=${token}; Path=/s/${slug}; HttpOnly; SameSite=Lax; Max-Age=2592000`);
  }
  return token;
}

async function storeData(req, slug, query = {}) {
  return api.get(req, `/api/v1/storefront/${encodeURIComponent(slug)}`, { query });
}

router.get('/:slug', async (req, res, next) => {
  try {
    const token = cartToken(req, res, req.params.slug);
    const [data, cart] = await Promise.all([
      storeData(req, req.params.slug, { q: req.query.q || '', category: req.query.category || '', sort: req.query.sort || 'new', page: req.query.page || 1 }),
      api.get(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/cart`, { query: { token } })
    ]);
    if (data.status !== 200) return res.status(404).type('html').send(views.notFound({ locale: req.locale }));
    res.type('html').send(
      views.home({
        locale: req.locale,
        store: data.body.store,
        categories: data.body.categories,
        products: data.body.products,
        cart: cart.body,
        query: req.query,
        csrf: http.publicCsrf(req, res),
        added: req.query.added === '1',
        identity: data.body.identity,
        featured: data.body.featured || [],
        bestSellers: data.body.bestSellers || [],
        newArrivals: data.body.newArrivals || []
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/:slug/product/:id', async (req, res, next) => {
  try {
    const token = cartToken(req, res, req.params.slug);
    const [data, cart] = await Promise.all([
      api.get(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/products/${encodeURIComponent(req.params.id)}`),
      api.get(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/cart`, { query: { token } })
    ]);
    if (data.status !== 200) return res.status(404).type('html').send(views.notFound({ locale: req.locale }));
    const shop = await storeData(req, req.params.slug);
    res.type('html').send(
      views.productPage({
        locale: req.locale,
        store: shop.body.store,
        product: data.body.product,
        cart: cart.body,
        csrf: http.publicCsrf(req, res),
        flash: req.query.added ? { type: 'ok', message: bi(req.locale, 'تمت الإضافة للسلة.', 'Added to your cart.') } : null
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/:slug/cart', async (req, res, next) => {
  try {
    if (!http.verifyPublicCsrf(req)) {
      return errorView.send(res, 403, { titleAr: 'طلب غير صالح', titleEn: 'Invalid request', messageAr: 'أعد تحميل الصفحة.', messageEn: 'Reload the page.' });
    }
    const token = cartToken(req, res, req.params.slug);
    const result = await api.post(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/cart`, {
      token,
      product_id: req.body.product_id,
      quantity: req.body.quantity
    });
    if (result.status !== 200) {
      return res.redirect(303, `/s/${req.params.slug}/product/${req.body.product_id}`);
    }
    // An add from the shop grid confirms where the click was, not on a new page.
    if (req.body.return_to === 'shop') {
      return res.redirect(303, `/s/${req.params.slug}?added=1`);
    }
    return res.redirect(303, `/s/${req.params.slug}/product/${req.body.product_id}?added=1`);
  } catch (err) {
    return next(err);
  }
});

router.post('/:slug/cart/remove', async (req, res, next) => {
  try {
    if (!http.verifyPublicCsrf(req)) {
      return errorView.send(res, 403, { titleAr: 'طلب غير صالح', titleEn: 'Invalid request', messageAr: 'أعد تحميل الصفحة.', messageEn: 'Reload the page.' });
    }
    const token = cartToken(req, res, req.params.slug);
    // Removing an item is a cart edit; the API exposes the cart contents, and the
    // page clears the line through the same add endpoint contract.
    const cart = await api.get(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/cart`, { query: { token } });
    if (cart.status === 200) {
      await api.post(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/cart/remove`, { token, product_id: req.body.product_id });
    }
    return res.redirect(303, `/s/${req.params.slug}/cart`);
  } catch (err) {
    return next(err);
  }
});

router.get('/:slug/cart', async (req, res, next) => {
  try {
    const token = cartToken(req, res, req.params.slug);
    const [shop, cart] = await Promise.all([
      storeData(req, req.params.slug),
      api.get(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/cart`, { query: { token } })
    ]);
    if (shop.status !== 200) return res.status(404).type('html').send(views.notFound({ locale: req.locale }));
    res.type('html').send(views.cartPage({ locale: req.locale, store: shop.body.store, cart: cart.body, csrf: http.publicCsrf(req, res) }));
  } catch (err) {
    next(err);
  }
});

router.get('/:slug/checkout', async (req, res, next) => {
  try {
    const token = cartToken(req, res, req.params.slug);
    const [shop, cart] = await Promise.all([
      storeData(req, req.params.slug),
      api.get(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/cart`, { query: { token } })
    ]);
    if (shop.status !== 200) return res.status(404).type('html').send(views.notFound({ locale: req.locale }));
    if (!cart.body.items.length) return res.redirect(303, `/s/${req.params.slug}/cart`);
    const storeService = require('../services/store');
    const cities = storeService.deliveryCities(shop.body.store.tenant_id);
    res.type('html').send(
      views.checkoutPage({
        locale: req.locale,
        store: shop.body.store,
        cart: cart.body,
        csrf: http.publicCsrf(req, res),
        cities,
        quote: cities.length ? storeService.shippingQuote(shop.body.store, { token, city: '', paymentMethod: 'cod' }) : null
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/:slug/checkout', async (req, res, next) => {
  try {
    if (!http.verifyPublicCsrf(req)) {
      return errorView.send(res, 403, { titleAr: 'طلب غير صالح', titleEn: 'Invalid request', messageAr: 'أعد تحميل الصفحة.', messageEn: 'Reload the page.' });
    }
    const token = cartToken(req, res, req.params.slug);
    const [shop, cart] = await Promise.all([
      storeData(req, req.params.slug),
      api.get(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/cart`, { query: { token } })
    ]);
    const result = await api.post(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/checkout`, {
      token,
      name: req.body.name,
      phone: req.body.phone,
      email: req.body.email,
      address: req.body.address,
      city: req.body.city,
      notes: req.body.notes,
      coupon: req.body.coupon,
      payment_method: req.body.payment_method
    });
    if (result.status !== 201) {
      return res.status(result.status === 429 ? 429 : 422).type('html').send(
        views.checkoutPage({
          locale: req.locale,
          store: shop.body.store,
          cart: cart.body,
          csrf: http.publicCsrf(req, res),
          error: (result.body && result.body.error && (req.locale === 'en' ? result.body.error.message : result.body.error.message_ar)) || 'تعذر إتمام الطلب'
        })
      );
    }
    const order = result.body.order;
    res.type('html').send(
      views.confirmation({
        locale: req.locale,
        store: shop.body.store,
        order,
        cart: { items: [], count: 0 }
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/:slug/reviews', async (req, res, next) => {
  try {
    if (!http.verifyPublicCsrf(req)) {
      return errorView.send(res, 403, { titleAr: 'طلب غير صالح', titleEn: 'Invalid request', messageAr: 'أعد تحميل الصفحة.', messageEn: 'Reload the page.' });
    }
    await api.post(req, `/api/v1/storefront/${encodeURIComponent(req.params.slug)}/reviews`, {
      product_id: req.body.product_id,
      name: req.body.name,
      rating: req.body.rating,
      body: req.body.body
    });
    res.redirect(303, `/s/${req.params.slug}/product/${req.body.product_id}`);
  } catch (err) {
    next(err);
  }
});

// A path under a store that this router does not serve is still that store's
// address, so the answer is a plain page of its own and never the platform's 404.
router.use('/:slug', (req, res) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const tenant = slug ? require('../services/tenants').getBySlug(slug) : null;
  return neutral.send(res, { locale: req.locale, tenant, status: 404 });
});

module.exports = router;
