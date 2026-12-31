'use strict';
/**
 * The company layer's endpoints.
 *
 * Same contract as the rest of /api/v1: every page reads through here, so the
 * public pages have no data path of their own and the request form passes the
 * same validation, CSRF and rate limiting as registration does.
 *
 * The public reads are open. The write is the one door a stranger may use, and
 * it is limited twice: by address (a flood) and by phone (one person pressing
 * the button ten times).
 */
const config = require('../config');
const security = require('../core/security');
const audit = require('../core/audit');
const company = require('../services/company');

module.exports = function register({ def, ApiError }) {
  def({
    method: 'GET',
    path: '/public/company/categories',
    tags: ['company'],
    summary: 'The kinds of work ZENO sells, with what is ready under each',
    auth: 'public',
    handler: () => {
      const categories = company.listCategories().map((category) => {
        const products = company.productsInCategory(category.id);
        return {
          ...category,
          product_count: products.length,
          live_count: products.filter((p) => p.status === 'live').length,
          service_count: company.servicesInCategory(category.id).length
        };
      });
      return { status: 200, body: { categories } };
    }
  });

  def({
    method: 'GET',
    path: '/public/company/categories/:slug',
    tags: ['company'],
    summary: 'One category, the products under it, and the services that deliver it',
    auth: 'public',
    handler: (ctx) => {
      const category = company.getCategory(ctx.params.slug);
      if (!category || category.status !== 'published') {
        throw new ApiError(404, 'not_found', 'Category not found', 'النوع ده مش موجود');
      }
      const products = company.productsInCategory(category.id);
      return {
        status: 200,
        body: {
          category,
          products: products.map((product) => ({ ...product, door: company.productDoor(product) })),
          services: company.servicesInCategory(category.id)
        }
      };
    }
  });

  def({
    method: 'GET',
    path: '/public/company/products',
    tags: ['company'],
    summary: 'The product catalogue, each with the one door it leads to',
    auth: 'public',
    handler: () => {
      const products = company.listProducts().map((product) => ({
        ...product,
        door: company.productDoor(product)
      }));
      return { status: 200, body: { products } };
    }
  });

  def({
    method: 'GET',
    path: '/public/company/products/:slug',
    tags: ['company'],
    summary: 'One product: the problem it solves, its features, and its door',
    auth: 'public',
    handler: (ctx) => {
      const product = company.getProduct(ctx.params.slug);
      if (!product || product.status === 'retired') {
        throw new ApiError(404, 'not_found', 'Product not found', 'المنتج ده مش موجود');
      }
      return { status: 200, body: { product, door: company.productDoor(product) } };
    }
  });

  def({
    method: 'GET',
    path: '/public/company/services',
    tags: ['company'],
    summary: 'The services ZENO delivers',
    auth: 'public',
    handler: () => ({ status: 200, body: { services: company.listServices() } })
  });

  def({
    method: 'GET',
    path: '/public/company/services/:slug',
    tags: ['company'],
    summary: 'One service, its deliverables and the ready products beside it',
    auth: 'public',
    handler: (ctx) => {
      const service = company.getService(ctx.params.slug);
      if (!service || service.status !== 'published') {
        throw new ApiError(404, 'not_found', 'Service not found', 'الخدمة دي مش موجودة');
      }
      return {
        status: 200,
        body: {
          service,
          products: service.category_id ? company.productsInCategory(service.category_id) : []
        }
      };
    }
  });

  def({
    method: 'GET',
    path: '/public/company/sectors',
    tags: ['company'],
    summary: 'The sectors ZENO serves',
    auth: 'public',
    handler: () => ({ status: 200, body: { sectors: company.listSectors() } })
  });

  def({
    method: 'GET',
    path: '/public/company/sectors/:slug',
    tags: ['company'],
    summary: 'One sector and the problems recorded in it',
    auth: 'public',
    handler: (ctx) => {
      const sector = company.getSector(ctx.params.slug);
      if (!sector || sector.status !== 'published') {
        throw new ApiError(404, 'not_found', 'Sector not found', 'القطاع ده مش موجود');
      }
      return { status: 200, body: { sector, problems: company.listProblems({ sectorId: sector.id }) } };
    }
  });

  def({
    method: 'GET',
    path: '/public/company/problems',
    tags: ['company'],
    summary: 'The problem record, with the stage and the confidence of each one',
    auth: 'public',
    handler: () => ({ status: 200, body: { problems: company.listProblems() } })
  });

  def({
    method: 'GET',
    path: '/public/company/problems/:slug',
    tags: ['company'],
    summary: 'One problem: its evidence, its stage and the solution proposed',
    auth: 'public',
    handler: (ctx) => {
      const problem = company.getProblem(ctx.params.slug);
      if (!problem || problem.stage === 'archived') {
        throw new ApiError(404, 'not_found', 'Problem not found', 'المشكلة دي مش موجودة');
      }
      return { status: 200, body: { problem } };
    }
  });

  def({
    method: 'GET',
    path: '/public/company/faqs',
    tags: ['company'],
    summary: 'The published questions and answers',
    auth: 'public',
    handler: () => ({ status: 200, body: { faqs: company.listFaqs() } })
  });

  def({
    method: 'POST',
    path: '/public/leads',
    tags: ['company'],
    summary: 'Ask for a quote, a consultation or a reply (public, rate limited)',
    auth: 'public',
    body: {
      kind: 'quote | consultation | contact',
      name: 'string',
      phone: 'string',
      email: 'string',
      company_name: 'string',
      sector_id: 'string',
      service_id: 'string',
      product_id: 'string',
      budget: 'string',
      timeline: 'string',
      message: 'string',
      source_path: 'string'
    },
    handler: (ctx) => {
      // A field no person fills. When it arrives filled, the answer is the same
      // shape a real submission gets and nothing is written: a bot that is told
      // it failed just tries again.
      if (String((ctx.body && ctx.body.website) || '').trim()) {
        return { status: 201, body: { reference: 'ZQ-000000', status: 'new', accepted: false } };
      }
      const phone = String((ctx.body && ctx.body.phone) || '').trim();
      const phoneGate = security.limiter.guard(`lead-phone:${phone}`, 4, 3600_000);
      const ipGate = security.limiter.guard(`lead-ip:${ctx.req.ip}`, 12, 3600_000);
      if (!phoneGate.allowed || !ipGate.allowed) {
        throw new ApiError(429, 'rate_limited', 'Too many requests', 'محاولات كتير، جرّب بعد شوية');
      }
      let created;
      try {
        created = company.createLead({
          ...(ctx.body || {}),
          locale: ctx.locale,
          source_path: (ctx.body && ctx.body.source_path) || ctx.req.headers.referer || '',
          ip_hash: security.sha256(`lead:${ctx.req.ip}:${config.sessionSecret}`)
        });
      } catch (err) {
        if (err.code === 'invalid_lead') {
          throw new ApiError(422, 'validation_failed', 'Validation failed', 'بيانات غير صحيحة', { fields: err.fields });
        }
        throw err;
      }
      return { status: 201, body: { reference: created.reference, status: created.status, accepted: true } };
    }
  });

  // ── Control: the requests the founder actually reads ────────────────────
  def({
    method: 'GET',
    path: '/leads',
    tags: ['leads'],
    summary: 'Client requests with the pipeline counts',
    auth: 'platform',
    permission: 'control.leads.view',
    query: ['status', 'kind'],
    handler: (ctx) => ({
      status: 200,
      body: {
        leads: company.listLeads({ status: String(ctx.query.status || ''), kind: String(ctx.query.kind || '') }),
        counts: company.leadCounts()
      }
    })
  });

  def({
    method: 'GET',
    path: '/leads/:id',
    tags: ['leads'],
    summary: 'One client request',
    auth: 'platform',
    permission: 'control.leads.view',
    handler: (ctx) => {
      const lead = company.getLead(ctx.params.id);
      if (!lead) throw new ApiError(404, 'not_found', 'Request not found', 'الطلب ده مش موجود');
      return { status: 200, body: { lead, statuses: company.LEAD_STATUSES } };
    }
  });

  def({
    method: 'POST',
    path: '/leads/:id/status',
    tags: ['leads'],
    summary: 'Move a client request along the pipeline (audited)',
    auth: 'platform',
    permission: 'control.leads.manage',
    csrf: true,
    body: { status: 'new | contacted | qualified | proposal | won | lost' },
    handler: (ctx) => {
      const before = company.getLead(ctx.params.id);
      if (!before) throw new ApiError(404, 'not_found', 'Request not found', 'الطلب ده مش موجود');
      let after;
      try {
        after = company.setLeadStatus(before.id, String((ctx.body && ctx.body.status) || ''));
      } catch (err) {
        throw new ApiError(422, 'validation_failed', 'Unknown status', 'حالة غير معروفة');
      }
      audit.log(ctx.req, {
        action: 'lead.status_changed',
        entityType: 'lead',
        entityId: before.id,
        meta: { from: before.status, to: after.status, reference: before.reference }
      });
      return { status: 200, body: { lead: after } };
    }
  });
};
