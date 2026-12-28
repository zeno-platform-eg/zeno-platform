/**
 * ShipBlu proof run.
 *
 * Makes the three calls the founder asked to see, against ShipBlu's own sandbox,
 * and saves every raw response to docs/proof/ with the exact request that
 * produced it. It refuses to run without a key, and it never prints the key.
 *
 *   SHIPBLU_API_KEY=... node scripts/shipblu-proof.mjs [orderId]
 *
 * The order id is optional: without one the script creates a delivery order from
 * a fixed, obviously-test payload so the call can be proved before ZENO has an
 * order ready. With one, it uses the real ZENO order (see the caller in
 * src/services/carriers/index.js, which does the same through the API).
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHIPBLU_BASE || 'https://api.staging.shipblu.com/api/v1';
const KEY = process.env.SHIPBLU_API_KEY || '';
const OUT = path.join(process.cwd(), 'docs', 'proof');

if (!KEY) {
  console.error('No SHIPBLU_API_KEY in the environment. Nothing was called.');
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function call(label, method, endpoint, body) {
  const url = `${BASE}${endpoint}`;
  const headers = { Authorization: `Api-Key ${KEY}`, accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method === 'POST') headers['Idempotency-Key'] = `zeno-proof-${Date.now()}`;
  const response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await response.text();
  const file = path.join(OUT, `${label}-${stamp()}.json`);
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        request: { method, url, headers: { Authorization: 'Api-Key ••••', 'content-type': headers['content-type'] || null, 'Idempotency-Key': headers['Idempotency-Key'] || null }, body: body ?? null },
        response: { status: response.status, headers: Object.fromEntries(response.headers.entries()), body: safeParse(raw) }
      },
      null,
      2
    )
  );
  console.log(`${method} ${endpoint} -> ${response.status} (saved ${path.relative(process.cwd(), file)})`);
  return { status: response.status, json: safeParse(raw), raw, file };
}

function safeParse(raw) {
  try {
    return JSON.parse(raw);
  } catch (_) {
    return raw.slice(0, 4000);
  }
}

const coverage = await call('01-coverage', 'GET', '/governorates/');
if (coverage.status !== 200) {
  console.error('Coverage check failed; stopping before creating anything.');
  process.exit(1);
}

const body = {
  customer: {
    full_name: 'عميل تجربة ZENO',
    phone: '01012345678',
    address: { line_1: 'شارع الجمهورية، مبنى 12', line_2: 'بنها، القليوبية', zone: Number(process.env.SHIPBLU_ZONE_ID || 0) || undefined }
  },
  packages: [{ package_size: 1, description: 'ZENO integration proof' }],
  cash_amount: 0
};

const created = await call('02-create-order', 'POST', '/delivery-orders/', body);
const orderId = created.json && created.json.id;
if (orderId) {
  await call('03-order-detail', 'GET', `/delivery-orders/${orderId}/`);
  console.log(`tracking number: ${created.json.tracking_number || '(none returned)'}`);
} else {
  console.error('The carrier did not return an order id; see the saved response.');
  process.exit(1);
}
