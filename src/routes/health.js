'use strict';
/**
 * `/health` for a deployment that does not mount the public router.
 *
 * The merchant platform answers health from its public router. The company
 * platform has no public router — it does not serve `/register` or `/` — so it
 * needs the same answer from its own small router. Both ask the API, so both
 * report the same thing: whether the database answers and how many migrations it
 * carries.
 */
const express = require('express');
const api = require('../core/internalApi');

const router = express.Router();

router.get('/health', async (req, res, next) => {
  try {
    const result = await api.get(req, '/api/v1/health');
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
