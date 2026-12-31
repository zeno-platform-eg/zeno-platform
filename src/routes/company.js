'use strict';
/**
 * The company site's page controllers.
 *
 * Same shape as the rest of the app: no SQL here, every read and write is an
 * /api/v1 call over loopback with the visitor's own cookie. That is what makes
 * the request form as protected as registration — CSRF, validation and rate
 * limits are the API's, not this file's copy of them.
 *
 * The two faces meet here. A product page asks the API which door it has, and
 * the door that comes back is the one that gets rendered; a person who is
 * already signed in keeps his session across the showcase, so the header offers
 * his account instead of asking him to register again.
 */
const express = require('express');
const api = require('../core/internalApi');
const http = require('../core/http');
const sessions = require('../core/sessions');
const views = require('../views/company');
const errorView = require('../views/error');

const router = express.Router();

// The showcase reads the tenant session only to know whether to offer the
// account. It never requires it, and it never reads a tenant's data.
//
// Scoped to this router's own paths on purpose: this router is mounted at '/',
// so a plain router.use() would run the app-session loader on every request in
// the application — including the registration form and the merchant storefront
// that are mounted after it — and overwrite the session state they had already
// resolved. The loader belongs on the pages that ask for it.
const COMPANY_PATHS = ['/categories', '/products', '/solutions', '/sectors', '/discovery', '/faq', '/quote', '/consultation', '/contact', '/thanks'];
router.use(COMPANY_PATHS, sessions.load('app'));

async function brandOf(req) {
  const res = await api.get(req, '/api/v1/public/brand');
  return res.status === 200 && res.body.brand ? res.body.brand : { name: 'ZENO', nameAr: 'زينو للبرمجة', tagline: 'POWER YOUR BUSINESS.' };
}

function signedIn(req) {
  return !!(req.user && req.user.status !== 'suspended');
}

function notFound(res, locale) {
  return errorView.send(res, 404, {
    titleAr: 'الصفحة مش موجودة',
    titleEn: 'Page not found',
    messageAr: 'الرابط اللي فتحته مش موجود.',
    messageEn: 'The page you requested does not exist.',
    locale
  });
}

// ── Categories ────────────────────────────────────────────────────────────
router.get('/categories', async (req, res, next) => {
  try {
    const [brand, list] = await Promise.all([brandOf(req), api.get(req, '/api/v1/public/company/categories')]);
    res.type('html').send(
      views.categoriesPage({ locale: req.locale, brand, categories: list.body.categories || [], signedIn: signedIn(req) })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/categories/:slug', async (req, res, next) => {
  try {
    const [brand, one] = await Promise.all([
      brandOf(req),
      api.get(req, `/api/v1/public/company/categories/${encodeURIComponent(req.params.slug)}`)
    ]);
    if (one.status !== 200) return notFound(res, req.locale);
    res.type('html').send(
      views.categoryPage({
        locale: req.locale,
        brand,
        category: one.body.category,
        products: one.body.products || [],
        services: one.body.services || [],
        signedIn: signedIn(req)
      })
    );
  } catch (err) {
    next(err);
  }
});

// ── Products ──────────────────────────────────────────────────────────────
router.get('/products', async (req, res, next) => {
  try {
    const [brand, list] = await Promise.all([brandOf(req), api.get(req, '/api/v1/public/company/products')]);
    res.type('html').send(
      views.productsPage({ locale: req.locale, brand, products: list.body.products || [], signedIn: signedIn(req) })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/products/:slug', async (req, res, next) => {
  try {
    const [brand, one] = await Promise.all([
      brandOf(req),
      api.get(req, `/api/v1/public/company/products/${encodeURIComponent(req.params.slug)}`)
    ]);
    if (one.status !== 200) return notFound(res, req.locale);
    res.type('html').send(
      views.productPage({
        locale: req.locale,
        brand,
        product: one.body.product,
        door: one.body.door,
        signedIn: signedIn(req)
      })
    );
  } catch (err) {
    next(err);
  }
});

// ── Solutions (services) ──────────────────────────────────────────────────
router.get('/solutions', async (req, res, next) => {
  try {
    const [brand, list] = await Promise.all([brandOf(req), api.get(req, '/api/v1/public/company/services')]);
    res.type('html').send(
      views.solutionsPage({ locale: req.locale, brand, services: list.body.services || [], signedIn: signedIn(req) })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/solutions/:slug', async (req, res, next) => {
  try {
    const [brand, one] = await Promise.all([
      brandOf(req),
      api.get(req, `/api/v1/public/company/services/${encodeURIComponent(req.params.slug)}`)
    ]);
    if (one.status !== 200) return notFound(res, req.locale);
    res.type('html').send(
      views.servicePage({
        locale: req.locale,
        brand,
        service: one.body.service,
        products: one.body.products || [],
        signedIn: signedIn(req)
      })
    );
  } catch (err) {
    next(err);
  }
});

// ── Sectors ───────────────────────────────────────────────────────────────
router.get('/sectors', async (req, res, next) => {
  try {
    const [brand, list] = await Promise.all([brandOf(req), api.get(req, '/api/v1/public/company/sectors')]);
    res.type('html').send(
      views.sectorsPage({ locale: req.locale, brand, sectors: list.body.sectors || [], signedIn: signedIn(req) })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/sectors/:slug', async (req, res, next) => {
  try {
    const [brand, one] = await Promise.all([
      brandOf(req),
      api.get(req, `/api/v1/public/company/sectors/${encodeURIComponent(req.params.slug)}`)
    ]);
    if (one.status !== 200) return notFound(res, req.locale);
    res.type('html').send(
      views.sectorPage({
        locale: req.locale,
        brand,
        sector: one.body.sector,
        problems: one.body.problems || [],
        signedIn: signedIn(req)
      })
    );
  } catch (err) {
    next(err);
  }
});

// ── Discovery ─────────────────────────────────────────────────────────────
router.get('/discovery', async (req, res, next) => {
  try {
    const [brand, list] = await Promise.all([brandOf(req), api.get(req, '/api/v1/public/company/problems')]);
    res.type('html').send(
      views.discoveryPage({ locale: req.locale, brand, problems: list.body.problems || [], signedIn: signedIn(req) })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/discovery/:slug', async (req, res, next) => {
  try {
    const [brand, one] = await Promise.all([
      brandOf(req),
      api.get(req, `/api/v1/public/company/problems/${encodeURIComponent(req.params.slug)}`)
    ]);
    if (one.status !== 200) return notFound(res, req.locale);
    res.type('html').send(
      views.problemPage({ locale: req.locale, brand, problem: one.body.problem, signedIn: signedIn(req) })
    );
  } catch (err) {
    next(err);
  }
});

// ── FAQ ───────────────────────────────────────────────────────────────────
router.get('/faq', async (req, res, next) => {
  try {
    const [brand, list] = await Promise.all([brandOf(req), api.get(req, '/api/v1/public/company/faqs')]);
    res.type('html').send(
      views.faqPage({ locale: req.locale, brand, faqs: list.body.faqs || [], signedIn: signedIn(req) })
    );
  } catch (err) {
    next(err);
  }
});

// ── The request door: one page per intent, one table for all of them ──────
const REQUEST_KINDS = { quote: 'quote', consultation: 'consultation', contact: 'contact' };

async function requestContext(req) {
  const [brand, sectors, services, products] = await Promise.all([
    brandOf(req),
    api.get(req, '/api/v1/public/company/sectors'),
    api.get(req, '/api/v1/public/company/services'),
    api.get(req, '/api/v1/public/company/products')
  ]);
  return {
    brand,
    sectors: sectors.body.sectors || [],
    services: services.body.services || [],
    products: products.body.products || []
  };
}

/** Turn the query string into the ids the form starts with. */
function prefill(req, { sectors, services, products }) {
  const values = { source_path: String(req.query.source || req.path) };
  const product = products.find((row) => row.slug === String(req.query.product || ''));
  if (product) values.product_id = product.id;
  const service = services.find((row) => row.slug === String(req.query.service || ''));
  if (service) values.service_id = service.id;
  const sector = sectors.find((row) => row.slug === String(req.query.sector || ''));
  if (sector) values.sector_id = sector.id;
  return values;
}

for (const kind of Object.keys(REQUEST_KINDS)) {
  router.get(`/${kind}`, async (req, res, next) => {
    try {
      const context = await requestContext(req);
      const csrf = http.publicCsrf(req, res);
      res.type('html').send(
        views.requestPage({
          locale: req.locale,
          brand: context.brand,
          kind,
          csrf,
          values: prefill(req, context),
          sectors: context.sectors,
          services: context.services,
          products: context.products,
          signedIn: signedIn(req)
        })
      );
    } catch (err) {
      next(err);
    }
  });

  router.post(`/${kind}`, async (req, res, next) => {
    try {
      if (!http.verifyPublicCsrf(req)) {
        return errorView.send(res, 403, {
          titleAr: 'طلب غير صالح',
          titleEn: 'Invalid request',
          messageAr: 'الصفحة انتهت صلاحيتها. أعد تحميلها وحاول تاني.',
          messageEn: 'The page expired. Reload it and try again.',
          locale: req.locale
        });
      }
      const result = await api.post(req, '/api/v1/public/leads', { ...req.body, kind });
      if (result.status === 201) {
        return res.redirect(
          303,
          `/thanks?kind=${kind}&ref=${encodeURIComponent(result.body.reference || '')}&lang=${req.locale}`
        );
      }
      if (result.status === 429) return http.tooMany(res, 60);
      const context = await requestContext(req);
      const csrf = http.publicCsrf(req, res);
      return res.status(422).type('html').send(
        views.requestPage({
          locale: req.locale,
          brand: context.brand,
          kind,
          csrf,
          values: req.body,
          errors: (result.body && result.body.error && result.body.error.fields) || {},
          sectors: context.sectors,
          services: context.services,
          products: context.products,
          signedIn: signedIn(req)
        })
      );
    } catch (err) {
      return next(err);
    }
  });
}

router.get('/thanks', async (req, res, next) => {
  try {
    const brand = await brandOf(req);
    const kind = REQUEST_KINDS[String(req.query.kind || '')] ? String(req.query.kind) : 'contact';
    res.type('html').send(
      views.requestThanksPage({
        locale: req.locale,
        brand,
        kind,
        reference: String(req.query.ref || '—'),
        signedIn: signedIn(req)
      })
    );
  } catch (err) {
    next(err);
  }
});

module.exports = router;
