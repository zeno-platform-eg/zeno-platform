'use strict';
/**
 * Fills the demo store's customer inbox with conversations built from its own
 * orders: the customer names and phones are the ones already in the store, and
 * the messages are written here because a demo needs something to open.
 *
 * Idempotent: running it twice does not duplicate a thread.
 */
const db = require('../src/db');
const inbox = require('../src/services/inbox');

const tenant = db.get("SELECT id, name FROM tenants WHERE slug = 'tenant'");
if (!tenant) {
  console.log('demo tenant not found; nothing seeded');
  process.exit(0);
}

const existing = db.get('SELECT COUNT(*) AS n FROM customer_threads WHERE tenant_id = ?', [tenant.id]);
if (Number(existing.n) > 0) {
  console.log(`inbox already has ${existing.n} threads for ${tenant.name}; nothing to do`);
  process.exit(0);
}

const customers = db.all(
  `SELECT customer_name, phone, MAX(created_at) AS last_order
     FROM orders WHERE tenant_id = ? AND customer_name IS NOT NULL
     GROUP BY customer_name ORDER BY last_order DESC LIMIT 3`,
  [tenant.id]
);

const scripts = [
  {
    body: 'مساء الخير، عايزة أعرف الطلب وصل فين؟',
    reply: 'أهلاً بيكي، طلبك خرج مع الشحن النهاردة وهيوصلك خلال ٢٤ ساعة.',
    followUp: 'تمام، شكراً ليكم.'
  },
  {
    body: 'فيه مقاس تاني للقميص ده؟',
    reply: 'أيوه متوفر مقاس L و XL، تحب أحجزلك واحد؟',
    followUp: null
  },
  {
    body: 'المنتج اللي وصلني فيه خربشة صغيرة، أعمل إيه؟',
    reply: 'آسفين على ده. ابعتلي صورة وأنا أرتّبلك استبدال فوراً.',
    followUp: 'هبعت الصورة حالاً، شكراً.'
  }
];

let created = 0;
customers.forEach((customer, index) => {
  const script = scripts[index % scripts.length];
  const threadId = inbox.createThread({
    tenantId: tenant.id,
    customerName: customer.customer_name,
    customerPhone: customer.phone
  });
  const base = Date.now() - (index + 1) * 3600 * 1000;
  inbox.addInbound({ tenantId: tenant.id, threadId, body: script.body, authorName: customer.customer_name, now: new Date(base) });
  inbox.addOutbound({ tenantId: tenant.id, threadId, body: script.reply, authorName: tenant.name, now: new Date(base + 600000) });
  if (script.followUp) {
    inbox.addInbound({ tenantId: tenant.id, threadId, body: script.followUp, authorName: customer.customer_name, now: new Date(base + 1200000) });
  }
  created += 1;
});

console.log(`seeded ${created} threads for ${tenant.name}`);
