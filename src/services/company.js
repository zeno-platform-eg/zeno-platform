'use strict';
/**
 * The company layer: what ZENO sells as a company, what it has found in the
 * market, and the people who ask for something.
 *
 * This is not the platform's tenancy code and it does not touch a tenant's
 * trading data. Everything here is a platform table (company_*), read and
 * written on the platform database, and the only link to a customer is the
 * user_id / tenant_id pair written when his account actually exists.
 *
 * Two rules are enforced here rather than in the views:
 *   · a product is only sellable when its status says `live`, and only then does
 *     it carry a plan code — a page cannot invent a buy button for a product
 *     that is not built;
 *   · a problem carries its stage and its confidence separately, so a hypothesis
 *     can never be rendered as a proven fact.
 */
const db = require('../db');
const security = require('../core/security');

const LEAD_KINDS = ['quote', 'consultation', 'contact'];
const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'];
const REFERENCE_PREFIX = { quote: 'ZQ', consultation: 'ZC', contact: 'ZM' };

function parseList(text) {
  try {
    const value = JSON.parse(String(text || '[]'));
    return Array.isArray(value) ? value.map((item) => String(item)) : [];
  } catch (err) {
    return [];
  }
}

function withList(row) {
  if (!row) return null;
  const copy = { ...row };
  if ('pain_points' in copy) copy.pain_points = parseList(copy.pain_points);
  if ('deliverables' in copy) copy.deliverables = parseList(copy.deliverables);
  if ('features' in copy) copy.features = parseList(copy.features);
  return copy;
}

// ── Sectors ───────────────────────────────────────────────────────────────
function listSectors({ includeDrafts = false } = {}) {
  const where = includeDrafts ? '' : "WHERE status = 'published'";
  return db.all(`SELECT * FROM company_sectors ${where} ORDER BY sort_order, name_ar`).map(withList);
}

function getSector(slug) {
  return withList(db.get('SELECT * FROM company_sectors WHERE slug = ?', [String(slug || '')]));
}

// ── Categories ────────────────────────────────────────────────────────────
function listCategories({ includeDrafts = false } = {}) {
  const where = includeDrafts ? '' : "WHERE status = 'published'";
  return db.all(`SELECT * FROM company_categories ${where} ORDER BY sort_order, name_ar`);
}

function getCategory(slug) {
  return db.get('SELECT * FROM company_categories WHERE slug = ?', [String(slug || '')]);
}

function productsInCategory(categoryId) {
  return db
    .all('SELECT * FROM company_products WHERE category_id = ? AND status <> ? ORDER BY sort_order, name_ar', [
      String(categoryId || ''),
      'retired'
    ])
    .map(withList);
}

function servicesInCategory(categoryId) {
  return db
    .all("SELECT * FROM company_services WHERE category_id = ? AND status = 'published' ORDER BY sort_order, name_ar", [
      String(categoryId || '')
    ])
    .map(withList);
}

// ── Services ──────────────────────────────────────────────────────────────
function listServices({ includeDrafts = false } = {}) {
  const where = includeDrafts ? '' : "WHERE status = 'published'";
  return db.all(`SELECT * FROM company_services ${where} ORDER BY sort_order, name_ar`).map(withList);
}

function getService(slug) {
  const row = withList(db.get('SELECT * FROM company_services WHERE slug = ?', [String(slug || '')]));
  if (row && row.category_id) row.category = db.get('SELECT * FROM company_categories WHERE id = ?', [row.category_id]);
  return row;
}

// ── Products ──────────────────────────────────────────────────────────────
function listProducts({ includeDrafts = false } = {}) {
  const where = includeDrafts ? '' : "WHERE status <> 'retired'";
  return db.all(`SELECT * FROM company_products ${where} ORDER BY sort_order, name_ar`).map(withList);
}

function getProduct(slug) {
  const row = withList(db.get('SELECT * FROM company_products WHERE slug = ?', [String(slug || '')]));
  if (row && row.category_id) row.category = db.get('SELECT * FROM company_categories WHERE id = ?', [row.category_id]);
  return row;
}

/**
 * Where a product's one call to action goes. It is decided by the row: a live
 * product with a plan is sold through the registration door that already creates
 * accounts; anything not built is a request, and the request form carries the
 * product id so the founder reads what the person actually asked for.
 */
function productDoor(product) {
  if (!product) return { kind: 'request', href: '/quote', labelAr: 'اطلب عرض سعر', labelEn: 'Ask for a quote' };
  if (product.status === 'live' && product.plan_code) {
    return {
      kind: 'subscribe',
      href: `/register?system=${encodeURIComponent(product.plan_code)}`,
      labelAr: 'اشترك الآن',
      labelEn: 'Subscribe now'
    };
  }
  return {
    kind: 'request',
    href: `/quote?product=${encodeURIComponent(product.slug)}`,
    labelAr: 'اطلب عرض سعر',
    labelEn: 'Ask for a quote'
  };
}

// ── Problems ──────────────────────────────────────────────────────────────
function listProblems({ sectorId = null, limit = 100 } = {}) {
  const rows = sectorId
    ? db.all(
        "SELECT * FROM company_problems WHERE sector_id = ? AND stage <> 'archived' ORDER BY priority, created_at DESC LIMIT ?",
        [String(sectorId), Number(limit) || 100]
      )
    : db.all(
        "SELECT * FROM company_problems WHERE stage <> 'archived' ORDER BY priority, created_at DESC LIMIT ?",
        [Number(limit) || 100]
      );
  return rows.map(withList);
}

function getProblem(slug) {
  const row = withList(db.get('SELECT * FROM company_problems WHERE slug = ?', [String(slug || '')]));
  if (!row) return null;
  if (row.sector_id) row.sector = getSectorById(row.sector_id);
  return row;
}

function getSectorById(id) {
  return withList(db.get('SELECT * FROM company_sectors WHERE id = ?', [String(id || '')]));
}

// ── FAQ ───────────────────────────────────────────────────────────────────
function listFaqs({ includeDrafts = false } = {}) {
  const where = includeDrafts ? '' : "WHERE status = 'published'";
  return db.all(`SELECT * FROM company_faqs ${where} ORDER BY sort_order, question_ar`);
}

// ── Leads ─────────────────────────────────────────────────────────────────
function newReference(kind) {
  const prefix = REFERENCE_PREFIX[kind] || 'ZL';
  return `${prefix}-${security.randomId('r').slice(2, 8).toUpperCase()}`;
}

/**
 * Validate one submission. The messages are returned as pairs so the page can
 * render the error in the language the person is reading, next to the field.
 */
function validateLead(input = {}) {
  const errors = {};
  const name = String(input.name || '').trim().slice(0, 120);
  const phone = String(input.phone || '').trim().slice(0, 40);
  const email = String(input.email || '').trim().slice(0, 160);
  const message = String(input.message || '').trim().slice(0, 4000);
  const kind = LEAD_KINDS.includes(input.kind) ? input.kind : '';
  if (!kind) errors.kind = { ar: 'نوع الطلب غير معروف', en: 'Unknown request type' };
  if (name.length < 2) errors.name = { ar: 'اكتب اسمك', en: 'Write your name' };
  if (!/^[0-9+\-\s()]{7,20}$/.test(phone)) errors.phone = { ar: 'اكتب رقم موبايل صحيح', en: 'Write a valid mobile number' };
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = { ar: 'اكتب بريد صحيح', en: 'Write a valid email' };
  if (kind === 'quote' && message.length < 10) {
    errors.message = { ar: 'اكتب المطلوب في سطرين على الأقل', en: 'Describe what you need in at least two lines' };
  }
  if (kind === 'consultation' && message.length < 5) {
    errors.message = { ar: 'اكتب موضوع الاستشارة', en: 'Write what the consultation is about' };
  }
  return { errors, clean: { kind, name, phone, email, message } };
}

function createLead(input = {}) {
  const { errors, clean } = validateLead(input);
  if (Object.keys(errors).length) {
    const err = new Error('invalid lead');
    err.code = 'invalid_lead';
    err.fields = errors;
    throw err;
  }
  // A reference the founder can read aloud on the phone, and a row id nobody
  // can guess. The reference is retried only on the unique index.
  const id = security.randomId('lead');
  const now = new Date().toISOString();
  const sector = input.sector_id ? db.get('SELECT id FROM company_sectors WHERE id = ?', [String(input.sector_id)]) : null;
  const service = input.service_id ? db.get('SELECT id FROM company_services WHERE id = ?', [String(input.service_id)]) : null;
  const product = input.product_id ? db.get('SELECT id FROM company_products WHERE id = ?', [String(input.product_id)]) : null;
  let reference = newReference(clean.kind);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      db.run(
        `INSERT INTO company_leads
          (id, reference, kind, name, phone, email, company_name, sector_id, service_id, product_id,
           budget, timeline, message, source_path, locale, status, ip_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`,
        [
          id,
          reference,
          clean.kind,
          clean.name,
          clean.phone,
          clean.email,
          String(input.company_name || '').trim().slice(0, 160),
          sector ? sector.id : null,
          service ? service.id : null,
          product ? product.id : null,
          String(input.budget || '').trim().slice(0, 60),
          String(input.timeline || '').trim().slice(0, 60),
          clean.message,
          String(input.source_path || '').slice(0, 200),
          input.locale === 'en' ? 'en' : 'ar',
          String(input.ip_hash || '').slice(0, 64),
          now,
          now
        ]
      );
      return { id, reference, status: 'new' };
    } catch (err) {
      if (!/unique|duplicate/i.test(String(err.message || ''))) throw err;
      reference = newReference(clean.kind);
    }
  }
  throw new Error('could not allocate a lead reference');
}

function listLeads({ status = '', kind = '', limit = 200 } = {}) {
  const clauses = [];
  const params = [];
  if (status && LEAD_STATUSES.includes(status)) {
    clauses.push('l.status = ?');
    params.push(status);
  }
  if (kind && LEAD_KINDS.includes(kind)) {
    clauses.push('l.kind = ?');
    params.push(kind);
  }
  params.push(Number(limit) || 200);
  return db.all(
    `SELECT l.*, s.name_ar AS sector_name_ar, s.name_en AS sector_name_en,
            v.name_ar AS service_name_ar, v.name_en AS service_name_en,
            p.name_ar AS product_name_ar, p.name_en AS product_name_en
       FROM company_leads l
       LEFT JOIN company_sectors s ON s.id = l.sector_id
       LEFT JOIN company_services v ON v.id = l.service_id
       LEFT JOIN company_products p ON p.id = l.product_id
      ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
      ORDER BY l.created_at DESC
      LIMIT ?`,
    params
  );
}

function leadCounts() {
  const rows = db.all('SELECT status, count(*) AS n FROM company_leads GROUP BY status');
  const counts = { all: 0 };
  for (const status of LEAD_STATUSES) counts[status] = 0;
  for (const row of rows) {
    counts[row.status] = Number(row.n);
    counts.all += Number(row.n);
  }
  return counts;
}

function getLead(id) {
  return db.get('SELECT * FROM company_leads WHERE id = ? OR reference = ?', [String(id || ''), String(id || '')]);
}

function setLeadStatus(id, status) {
  if (!LEAD_STATUSES.includes(status)) {
    const err = new Error('unknown lead status');
    err.code = 'unknown_status';
    throw err;
  }
  const lead = getLead(id);
  if (!lead) return null;
  db.run('UPDATE company_leads SET status = ?, updated_at = ? WHERE id = ?', [status, new Date().toISOString(), lead.id]);
  return getLead(lead.id);
}

/**
 * The join: a lead becomes attached to the account that now exists for the same
 * person. It is the same match client_registrations uses — the phone, or the
 * email — and it only ever fills an empty link, never moves one.
 */
function linkLeadToAccount({ userId = null, tenantId = null, email = '', phone = '' }) {
  if (!userId && !tenantId) return 0;
  const cleanEmail = String(email || '').trim();
  const cleanPhone = String(phone || '').trim();
  if (!cleanEmail && !cleanPhone) return 0;
  const match = `(user_id IS NULL OR user_id = '') AND ((email <> '' AND lower(email) = lower(?)) OR (phone <> '' AND phone = ?))`;
  const params = [cleanEmail, cleanPhone];
  const row = db.get(`SELECT count(*) AS n FROM company_leads WHERE ${match}`, params);
  const hits = row ? Number(row.n || 0) : 0;
  if (!hits) return 0;
  db.run(
    `UPDATE company_leads SET user_id = COALESCE(user_id, ?), tenant_id = COALESCE(tenant_id, ?), updated_at = ?
      WHERE ${match}`,
    [userId, tenantId, new Date().toISOString(), ...params]
  );
  return hits;
}

module.exports = {
  LEAD_KINDS,
  LEAD_STATUSES,
  listCategories,
  getCategory,
  productsInCategory,
  servicesInCategory,
  listSectors,
  getSector,
  getSectorById,
  listServices,
  getService,
  listProducts,
  getProduct,
  productDoor,
  listProblems,
  getProblem,
  listFaqs,
  validateLead,
  createLead,
  listLeads,
  leadCounts,
  getLead,
  setLeadStatus,
  linkLeadToAccount
};
