'use strict';
/**
 * Carrier webhook receiver.
 *
 * This route is deliberately outside the session and the CSRF guard: the
 * carrier is not a browser and has no cookie. The only proof that a request
 * came from it is the shared header value stored (encrypted) when the webhook
 * was registered, checked in constant time before anything is written.
 */
const express = require('express');
const webhooks = require('../services/carriers/webhooks');

const router = express.Router();

router.post('/carriers/:carrier/:tenantId', (req, res, next) => {
  let result;
  try {
  result = webhooks.receive({
    tenantId: req.params.tenantId,
    carrier: req.params.carrier,
    headers: req.headers,
    body: req.body,
    raw: JSON.stringify(req.body || {})
  });
  } catch (err) {
    if (process.env.NODE_ENV === 'test') console.error('[webhook]', err.message);
    return next(err);
  }
  // The carrier wants any 2xx within ten seconds; nothing slow happens here.
  return res.status(result.httpStatus).type('application/json').send(
    JSON.stringify(
      result.accepted
        ? { received: true, duplicate: result.duplicate, event: result.eventId }
        : { received: false, reason: result.reason }
    )
  );
});

module.exports = router;
