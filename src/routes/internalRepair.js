'use strict';
/**
 * A one-shot, token-guarded way to run the tenant repair on a host that has no
 * shell. It exists because the only other way in during an incident is a
 * container console that drops keystrokes, and a repair nobody can run is not
 * a repair.
 *
 * Three rules make it safe to ship while it is switched off:
 *   · the token comes from the environment and nothing else. Unset means the
 *     path answers exactly like any unknown URL, so a deploy without the token
 *     adds no reachable surface at all;
 *   · the token is compared in constant time, and a wrong one is refused
 *     before the tenant id is even read;
 *   · it does the same work as the script, through the same function, with the
 *     same refusals, and answers with counts and statuses only.
 *
 * It is meant to be removed in the next patch once the desk is up.
 */
const crypto = require('node:crypto');
const express = require('express');
const { repairTenant } = require('../services/tenantRepair');

const router = express.Router();

function same(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

router.post('/internal/repair/:tenant', async (req, res) => {
  const expected = String(process.env.ZENO_REPAIR_TOKEN || '');
  if (!expected) return res.status(404).type('text').send('Not found');
  if (!same(req.get('x-repair-token') || '', expected)) {
    return res.status(401).json({ ok: false, error: 'unauthorized' });
  }
  try {
    const result = await repairTenant({ tenantId: String(req.params.tenant || '') });
    return res.status(result.ok ? 200 : 500).json(result);
  } catch (err) {
    return res.status(500).json({ ok: false, steps: [], error: err.message });
  }
});

module.exports = router;
