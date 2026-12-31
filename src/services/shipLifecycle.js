'use strict';
/**
 * The shipment lifecycle.
 *
 * Sixteen states, a graph of legal moves between them, and a transition log that
 * chains every row to the one before it. A shipment's status is never written
 * directly by a screen: it moves through transition(), which checks the move,
 * requires a reason for the moves that need one, records who did it and when,
 * and stamps the hash chain so a deleted or edited row is detectable.
 */
const crypto = require('node:crypto');
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const audit = require('../core/audit');

/** Legal moves. Anything not listed here is refused. */
const NEXT = {
  new: ['confirmed', 'cancelled'],
  confirmed: ['awaiting_pickup', 'cancelled'],
  awaiting_pickup: ['picked_up', 'cancelled'],
  picked_up: ['at_sorting_centre', 'in_transit'],
  at_sorting_centre: ['in_transit', 'arrived_branch'],
  in_transit: ['arrived_branch', 'at_sorting_centre'],
  arrived_branch: ['with_courier', 'out_for_delivery'],
  with_courier: ['out_for_delivery', 'returned'],
  out_for_delivery: ['delivered', 'postponed', 'delivery_failed', 'refused'],
  postponed: ['out_for_delivery', 'with_courier', 'cancelled'],
  delivery_failed: ['out_for_delivery', 'returned', 'under_review'],
  refused: ['returned', 'under_review'],
  under_review: ['delivered', 'returned', 'cancelled'],
  returned: [],
  delivered: [],
  cancelled: []
};

/** Moves that must carry a reason. */
const NEEDS_REASON = ['cancelled', 'refused', 'delivery_failed', 'returned', 'under_review', 'postponed'];

/**
 * How a lifecycle state is stored in the legacy `shipments.status` column that
 * the counter, the storefront and the carrier webhooks read.
 */
/**
 * The legacy column only accepts five values (pending, out_for_delivery,
 * delivered, refused, postponed). Where the precise state has no legacy
 * equivalent it is stored as the closest one that keeps the old screens sane,
 * and `lifecycle_status` carries the truth. Replacing that column is part of
 * moving the Ship screens onto the lifecycle.
 */
const LEGACY = {
  delivered: 'delivered',
  refused: 'refused',
  postponed: 'postponed',
  out_for_delivery: 'out_for_delivery',
  cancelled: 'refused',
  returned: 'refused'
};

const SOURCES = {
  manual: ['يدوي', 'Manual'],
  courier: ['المندوب', 'Courier'],
  carrier: ['شركة الشحن', 'Carrier'],
  webhook: ['تحديث من الشركة', 'Carrier update'],
  system: ['النظام', 'System'],
  legacy: ['النظام — قبل السجل', 'System (pre-log)'],
  migration: ['ترحيل', 'Migration'],
  ship_screen: ['شاشة الشحن', 'Ship screen']
};

function sourceLabel(source, locale = 'ar') {
  const pair = SOURCES[source];
  if (!pair) return source || '—';
  return locale === 'en' ? pair[1] : pair[0];
}

function catalog() {
  return db.all('SELECT * FROM shipment_status_catalog WHERE is_active = 1 ORDER BY sort_order');
}

function label(key, locale = 'ar') {
  const row = db.get('SELECT name_ar, name_en FROM shipment_status_catalog WHERE key = ?', [key]);
  if (!row) return key;
  return locale === 'en' ? row.name_en : row.name_ar;
}

function legacyFor(lifecycle) {
  return LEGACY[lifecycle] || 'pending';
}

/**
 * The log, in the order it happened.
 *
 * This used to be `ORDER BY created_at, rowid`. `rowid` is a SQLite idea, and the
 * PostgreSQL translator turns it into `ctid` — the physical address of the tuple.
 * A physical address is not an order: an UPDATE rewrites a row at a new address,
 * so a row edited today sorts as if it were written today, and two transitions
 * inside the same millisecond were ordered by where the bytes happened to land.
 * The chain is money evidence, so its order cannot be a property of the disk.
 *
 * The order is `created_at` first, and the row's own id as the tiebreak: the id is
 * assigned once, never changes on update, and exists in every database this table
 * lives in (a merchant's own project carries the same table, built from a
 * baseline, so a new column would not exist there — an order that needs one would
 * break his log, not fix it).
 */
function history(tenantId, shipmentId) {
  return db.all(
    'SELECT * FROM shipment_transitions WHERE tenant_id = ? AND shipment_id = ? ORDER BY created_at, id',
    [tenantId, shipmentId]
  );
}

function hashRow(prevHash, row) {
  return crypto
    .createHash('sha256')
    .update(
      [prevHash || 'genesis', row.tenant_id, row.shipment_id, row.from_status || '', row.to_status, row.reason || '', row.actor_user_id || '', row.created_at].join('|')
    )
    .digest('hex');
}

/**
 * Check that the chain is intact: every row's hash matches its own content and
 * the hash of the row before it. Returns { ok, brokenAt }.
 */
function verifyChain(tenantId, shipmentId) {
  const rows = history(tenantId, shipmentId);
  if (!rows.length) return { ok: true, count: 0 };

  // First: every row against the predecessor it names. This check needs no
  // ordering at all — each row carries its own prev_hash — so an edited row is
  // caught wherever it sits and however the database returns the rows.
  for (const row of rows) {
    if (hashRow(row.prev_hash || null, row) !== row.hash) {
      return { ok: false, brokenAt: row.id, count: rows.length, reason: 'hash_mismatch' };
    }
  }

  // Then the structure: one start, every predecessor present exactly once, and
  // every row reachable from the start. A duplicate hash, a fork or a row whose
  // predecessor is gone is a broken log even when each row hashes to itself.
  const byHash = new Map();
  for (const row of rows) {
    if (byHash.has(row.hash)) return { ok: false, brokenAt: row.id, count: rows.length, reason: 'duplicate_hash' };
    byHash.set(row.hash, row);
  }
  const heads = rows.filter((row) => !row.prev_hash);
  const orphans = rows.filter((row) => row.prev_hash && !byHash.has(row.prev_hash));
  if (orphans.length) return { ok: false, brokenAt: orphans[0].id, count: rows.length, reason: 'missing_predecessor' };
  if (heads.length !== 1) return { ok: false, brokenAt: (heads[1] || rows[0]).id, count: rows.length, reason: 'wrong_start' };

  const seen = new Set();
  let row = heads[0];
  while (row) {
    seen.add(row.id);
    const next = rows.find((candidate) => (candidate.prev_hash || null) === row.hash && !seen.has(candidate.id));
    row = next || null;
  }
  if (seen.size !== rows.length) {
    const missed = rows.find((candidate) => !seen.has(candidate.id));
    return { ok: false, brokenAt: missed.id, count: rows.length, reason: 'unreachable' };
  }
  return { ok: true, count: rows.length };
}

/**
 * Move a shipment to a new state.
 *
 * `actor` is { id, name, role } — the user who did it, or the courier, or the
 * system. `source` says where the move came from: manual, courier, carrier,
 * webhook, system. The reason is required for the moves that carry consequence.
 */
function transition({ tenantId, shipmentId, to, reason = null, actor = null, source = 'manual', req = null, allowSameState = false }) {
  const shipment = db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
  if (!shipment) throw new Error('الشحنة مش موجودة');
  const target = String(to || '');
  if (!NEXT[target] && target !== 'new') throw new Error('حالة غير معروفة');
  const from = shipment.lifecycle_status || 'new';
  if (from === target) {
    if (!allowSameState) throw new Error('الشحنة في الحالة دي بالفعل');
    return shipment;
  }
  const allowed = NEXT[from] || [];
  if (!allowed.includes(target)) {
    throw new Error(`مش مسموح الانتقال من «${label(from)}» إلى «${label(target)}»`);
  }
  const note = validate.text(reason, { max: 300 });
  if (NEEDS_REASON.includes(target) && !note) throw new Error('السبب مطلوب في التغيير ده');

  const now = new Date().toISOString();
  // Two transitions can land inside the same millisecond, and a timestamp is only
  // an order if it is strictly increasing. The next row is stamped at least one
  // millisecond after the last one, so the log has a total order on every
  // database without a sequence column this table cannot carry on a merchant's
  // own project.
  const tail = db.get(
    'SELECT created_at FROM shipment_transitions WHERE tenant_id = ? AND shipment_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
    [tenantId, shipmentId]
  );
  let stamp = now;
  if (tail && tail.created_at && String(tail.created_at) >= stamp) {
    const previousMs = Date.parse(tail.created_at);
    const nextMs = (Number.isFinite(previousMs) ? previousMs : Date.parse(stamp)) + 1;
    stamp = new Date(nextMs).toISOString();
  }
  const actorId = actor && actor.id ? actor.id : req && req.user ? req.user.id : null;
  const actorName = actor && (actor.name || actor.fullName) ? actor.name || actor.fullName : req && req.user ? req.user.fullName : null;
  const actorRole = actor && actor.role ? actor.role : null;

  const previous = db.get('SELECT hash FROM shipment_transitions WHERE tenant_id = ? AND shipment_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', [tenantId, shipmentId]);
  const prevHash = previous ? previous.hash : null;
  const row = {
    id: security.randomId('trn'),
    tenant_id: tenantId,
    shipment_id: shipmentId,
    from_status: from,
    to_status: target,
    reason: note,
    actor_user_id: actorId,
    actor_name: actorName,
    actor_role: actorRole,
    source: String(source || 'manual'),
    created_at: stamp
  };
  const hash = hashRow(prevHash, row);

  db.tx(() => {
    db.run(
      `INSERT INTO shipment_transitions (id, tenant_id, shipment_id, from_status, to_status, reason, actor_user_id, actor_name, actor_role, source, created_at, prev_hash, hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.tenant_id, row.shipment_id, row.from_status, row.to_status, row.reason, row.actor_user_id, row.actor_name, row.actor_role, row.source, row.created_at, prevHash, hash]
    );
    db.run('UPDATE shipments SET lifecycle_status = ?, status = ?, status_at = ?, status_changed_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [
      target,
      legacyFor(target),
      now,
      now,
      now,
      shipmentId,
      tenantId
    ]);
  });
  if (req) audit.log(req, { action: 'ship.lifecycle', entityType: 'shipment', entityId: shipmentId, tenantId, meta: { from, to: target, reason: note } });
  return db.get('SELECT * FROM shipments WHERE id = ?', [shipmentId]);
}

/** The first entry in the log: the shipment as it was created. */
function open({ tenantId, shipmentId, status = 'new', actor = null, req = null, reason = null }) {
  const now = new Date().toISOString();
  const row = {
    id: security.randomId('trn'),
    tenant_id: tenantId,
    shipment_id: shipmentId,
    from_status: null,
    to_status: status,
    reason: validate.text(reason, { max: 300 }),
    actor_user_id: actor && actor.id ? actor.id : req && req.user ? req.user.id : null,
    actor_name: actor && (actor.name || actor.fullName) ? actor.name || actor.fullName : req && req.user ? req.user.fullName : null,
    actor_role: actor && actor.role ? actor.role : null,
    source: 'system',
    created_at: now
  };
  // The log may already have rows (a shipment imported from an older flow), so
  // the opening row chains onto the last one instead of starting a second chain.
  const previous = db.get(
    'SELECT hash FROM shipment_transitions WHERE tenant_id = ? AND shipment_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
    [tenantId, shipmentId]
  );
  const prevHash = previous ? previous.hash : null;
  db.run(
    `INSERT INTO shipment_transitions (id, tenant_id, shipment_id, from_status, to_status, reason, actor_user_id, actor_name, actor_role, source, created_at, prev_hash, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.id, row.tenant_id, row.shipment_id, null, row.to_status, row.reason, row.actor_user_id, row.actor_name, row.actor_role, row.source, row.created_at, prevHash, hashRow(prevHash, row)]
  );
  db.run('UPDATE shipments SET lifecycle_status = ?, status_changed_at = ? WHERE id = ? AND tenant_id = ?', [status, now, shipmentId, tenantId]);
  return row;
}

/**
 * The tariff that applies to a shipment, copied onto it at creation.
 *
 * A shipment is priced once. If the merchant's zone fee changes next month, the
 * old shipment keeps the number it was sold at, and the copy is what a dispute
 * is settled from.
 */
function snapshotTariff({ tenantId, shipmentId, tariff }) {
  const snapshot = JSON.stringify({ ...tariff, captured_at: new Date().toISOString() });
  db.run('UPDATE shipments SET tariff_snapshot = ? WHERE id = ? AND tenant_id = ?', [snapshot, shipmentId, tenantId]);
  return snapshot;
}

function tariffOf(shipment) {
  if (!shipment || !shipment.tariff_snapshot) return null;
  try {
    return JSON.parse(shipment.tariff_snapshot);
  } catch (_) {
    return null;
  }
}

/**
 * Record a move without the graph check.
 *
 * The older shipment screens and the carrier webhooks move a shipment straight
 * to its outcome (delivered, refused, postponed) without walking every state.
 * They still get a chained, attributable row here; the graph is enforced on the
 * new Ship screens, which is where an operator chooses the next state.
 */
function record({ tenantId, shipmentId, to, from = null, reason = null, actor = null, source = 'legacy', req = null }) {
  const shipment = db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
  if (!shipment) return null;
  const previous = db.get(
    'SELECT hash FROM shipment_transitions WHERE tenant_id = ? AND shipment_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
    [tenantId, shipmentId]
  );
  const prevHash = previous ? previous.hash : null;
  const now = new Date().toISOString();
  const row = {
    id: security.randomId('trn'),
    tenant_id: tenantId,
    shipment_id: shipmentId,
    from_status: from || shipment.lifecycle_status || 'new',
    to_status: String(to || ''),
    reason: validate.text(reason, { max: 300 }),
    actor_user_id: actor && actor.id ? actor.id : req && req.user ? req.user.id : null,
    actor_name: actor && (actor.name || actor.fullName) ? actor.name || actor.fullName : req && req.user ? req.user.fullName : null,
    actor_role: actor && actor.role ? actor.role : null,
    source: String(source || 'legacy'),
    created_at: now
  };
  db.run(
    `INSERT INTO shipment_transitions (id, tenant_id, shipment_id, from_status, to_status, reason, actor_user_id, actor_name, actor_role, source, created_at, prev_hash, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.id, row.tenant_id, row.shipment_id, row.from_status, row.to_status, row.reason, row.actor_user_id, row.actor_name, row.actor_role, row.source, row.created_at, prevHash, hashRow(prevHash, row)]
  );
  db.run('UPDATE shipments SET lifecycle_status = ?, status_changed_at = ? WHERE id = ? AND tenant_id = ?', [row.to_status, now, shipmentId, tenantId]);
  return row;
}

module.exports = {
  record,
  NEXT,
  NEEDS_REASON,
  SOURCES,
  sourceLabel,
  catalog,
  label,
  legacyFor,
  history,
  verifyChain,
  transition,
  open,
  snapshotTariff,
  tariffOf
};
