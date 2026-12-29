'use strict';
/** Public pages. All data comes from /api/v1. */
const express = require('express');
const api = require('../core/internalApi');
const http = require('../core/http');
const views = require('../views/public');
const errorView = require('../views/error');
const page = require('./pageContext');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const [brandRes, plansRes] = await Promise.all([api.get(req, '/api/v1/public/brand'), api.get(req, '/api/v1/plans')]);
    res.type('html').send(
      views.landing({
        locale: req.locale,
        brand: brandRes.body.brand,
        plans: plansRes.body.plans
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/about', async (req, res, next) => {
  try {
    const brandRes = await api.get(req, '/api/v1/public/brand');
    res.type('html').send(views.aboutPage({ locale: req.locale, brand: brandRes.body.brand }));
  } catch (err) {
    next(err);
  }
});

router.get('/pricing', async (req, res, next) => {
  try {
    const [brandRes, plansRes] = await Promise.all([api.get(req, '/api/v1/public/brand'), api.get(req, '/api/v1/plans')]);
    res.type('html').send(views.pricing({ locale: req.locale, brand: brandRes.body.brand, plans: plansRes.body.plans }));
  } catch (err) {
    next(err);
  }
});

router.get('/register', async (req, res, next) => {
  try {
    const brandRes = await api.get(req, '/api/v1/public/brand');
    const csrf = http.publicCsrf(req, res);
    res.type('html').send(
      views.registerPage({
        locale: req.locale,
        brand: brandRes.body.brand,
        csrf,
        values: { requested_system: req.query.system || '' }
      })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/register', async (req, res, next) => {
  try {
    if (!http.verifyPublicCsrf(req)) {
      return errorView.send(res, 403, {
        titleAr: 'طلب غير صالح',
        titleEn: 'Invalid request',
        messageAr: 'الصفحة انتهت صلاحيتها. أعد تحميلها وحاول تاني.',
        messageEn: 'The page expired. Reload it and try again.'
      });
    }
    const result = await api.post(req, '/api/v1/registrations', req.body);
    if (result.status === 201) {
      return res.redirect(
        303,
        `/register/success?ref=${encodeURIComponent(result.body.reference)}${result.body.status === 'approved' ? '&auto=1' : ''}&lang=${req.locale}`
      );
    }
    if (result.status === 429) return http.tooMany(res, 60);
    const brandRes = await api.get(req, '/api/v1/public/brand');
    const csrf = http.publicCsrf(req, res);
    return res.status(422).type('html').send(
      views.registerPage({
        locale: req.locale,
        brand: brandRes.body.brand,
        csrf,
        errors: (result.body && result.body.error && result.body.error.fields) || {},
        values: req.body
      })
    );
  } catch (err) {
    return next(err);
  }
});

// A client account is a person, not a system: his name, his number, his email
// and how to reach him. It is registered here and read in Control under
// "clients"; asking for a system is a different door, on the landing page and
// inside the client's own account.
router.get('/client/register', async (req, res, next) => {
  try {
    const brandRes = await api.get(req, '/api/v1/public/brand');
    const csrf = http.publicCsrf(req, res);
    return res.type('html').send(
      views.clientRegisterPage({ locale: req.locale, brand: brandRes.body.brand, csrf })
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/client/register', async (req, res, next) => {
  try {
    if (!http.verifyPublicCsrf(req)) {
      return errorView.send(res, 403, {
        titleAr: 'طلب غير صالح',
        titleEn: 'Invalid request',
        messageAr: 'الصفحة انتهت صلاحيتها. أعد تحميلها وحاول تاني.',
        messageEn: 'The page expired. Reload it and try again.'
      });
    }
    const clientsService = require('../services/clients');
    const name = String(req.body.name || '').trim();
    const phone = String(req.body.phone || '').trim();
    const email = String(req.body.email || '').trim();
    const errors = {};
    if (name.length < 2) errors.name = { ar: 'اكتب اسمك', en: 'Write your name' };
    if (!/^[0-9+\-\s()]{7,20}$/.test(phone)) errors.phone = { ar: 'اكتب رقم موبايل صحيح', en: 'Write a valid mobile number' };
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = { ar: 'اكتب بريد صحيح', en: 'Write a valid email' };
    if (Object.keys(errors).length) {
      const brandRes = await api.get(req, '/api/v1/public/brand');
      const csrf = http.publicCsrf(req, res);
      return res.status(422).type('html').send(
        views.clientRegisterPage({ locale: req.locale, brand: brandRes.body.brand, csrf, errors, values: req.body })
      );
    }
    const id = clientsService.create({ name, phone, email, contact: req.body.contact });
    // The same submission enters the Founder's queue: a person who fills this
    // form is asking for an account, and nothing about that should be discarded.
    let request = { created: false, reference: null };
    try {
      request = clientsService.ensureRequest({ name, phone, email, systemLink: req.body.contact });
    } catch (err) {
      req.log && req.log.warn && req.log.warn({ err }, 'client request not recorded');
    }
    const query = `ref=${encodeURIComponent(id)}&lang=${req.locale}${request.created ? '&queued=1' : '&queued=0'}`;
    return res.redirect(303, `/client/register/success?${query}`);
  } catch (err) {
    return next(err);
  }
});

router.get('/client/register/success', async (req, res, next) => {
  try {
    const brandRes = await api.get(req, '/api/v1/public/brand');
    return res.type('html').send(
      views.clientRegisterSuccess({
        locale: req.locale,
        brand: brandRes.body.brand,
        reference: String(req.query.ref || '')
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/register/success', async (req, res, next) => {
  try {
    const brandRes = await api.get(req, '/api/v1/public/brand');
    res.type('html').send(
      views.registerSuccess({
        locale: req.locale,
        brand: brandRes.body.brand,
        reference: String(req.query.ref || ''),
        autoApproved: req.query.auto === '1'
      })
    );
  } catch (err) {
    next(err);
  }
});

router.get('/set-password', async (req, res, next) => {
  try {
    const token = String(req.query.token || '');
    const [brandRes, check] = await Promise.all([
      api.get(req, '/api/v1/public/brand'),
      api.get(req, '/api/v1/auth/setup-token', { query: { token } })
    ]);
    if (check.status !== 200) {
      return errorView.send(res, 400, {
        titleAr: 'رابط غير صالح',
        titleEn: 'Invalid link',
        messageAr: 'رابط التفعيل منتهي أو مستخدم. اطلب رابط جديد من فريق الدعم.',
        messageEn: 'This setup link has expired or was already used. Ask support for a new one.'
      });
    }
    const csrf = http.publicCsrf(req, res);
    res.type('html').send(
      views.setPasswordPage({ locale: req.locale, brand: brandRes.body.brand, csrf, token, email: check.body.email })
    );
  } catch (err) {
    next(err);
  }
});

router.post('/set-password', async (req, res, next) => {
  try {
    if (!http.verifyPublicCsrf(req)) {
      return errorView.send(res, 403, {
        titleAr: 'طلب غير صالح',
        titleEn: 'Invalid request',
        messageAr: 'أعد تحميل الصفحة وحاول تاني.',
        messageEn: 'Reload the page and try again.'
      });
    }
    const brandRes = await api.get(req, '/api/v1/public/brand');
    const result = await api.post(req, '/api/v1/auth/setup-password', {
      token: req.body.token,
      password: req.body.password,
      password_confirm: req.body.password_confirm
    });
    if (result.status === 200) {
      return res.type('html').send(views.setPasswordPage({ locale: req.locale, brand: brandRes.body.brand, token: '', done: true }));
    }
    if (result.status === 429) return http.tooMany(res, 60);
    const csrf = http.publicCsrf(req, res);
    const message = (result.body && result.body.error && result.body.error.message_ar) || 'تعذر تفعيل الحساب';
    const messageEn = (result.body && result.body.error && result.body.error.message) || 'Could not activate the account';
    return res.status(422).type('html').send(
      views.setPasswordPage({
        locale: req.locale,
        brand: brandRes.body.brand,
        csrf,
        token: String(req.body.token || ''),
        email: '',
        error: req.locale === 'en' ? messageEn : message
      })
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/health', async (req, res, next) => {
  try {
    const result = await api.get(req, '/api/v1/health');
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
