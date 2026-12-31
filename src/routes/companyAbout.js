'use strict';
/**
 * `/about` on the company platform.
 *
 * It is its own router because it is the one path the two platforms both have
 * and must not share: on the merchant platform `/about` is the merchant's page
 * and stays exactly as it is, and on the company platform it is the company's.
 * A route guarded by config inside the company router would have been decided
 * once at require time, which is the wrong place for a decision that belongs to
 * the process being started.
 */
const express = require('express');
const api = require('../core/internalApi');
const sessions = require('../core/sessions');
const views = require('../views/company');

const router = express.Router();

router.use(sessions.load('app'));

router.get('/about', async (req, res, next) => {
  try {
    const brandRes = await api.get(req, '/api/v1/public/brand');
    const brand = brandRes.status === 200 && brandRes.body.brand ? brandRes.body.brand : { name: 'ZENO' };
    const signedIn = !!(req.user && req.user.status !== 'suspended');
    res.type('html').send(views.companyAboutPage({ locale: req.locale, brand, signedIn }));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
