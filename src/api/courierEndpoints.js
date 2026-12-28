'use strict';
/**
 * The courier portal's endpoints.
 *
 * A courier session is its own principal (`auth: 'courier'`): it is not a
 * workspace user and not platform staff, so every endpoint here refuses any
 * other session, and each one reads the courier and the tenant from the session
 * rather than from the request. A courier therefore cannot name another courier
 * or another tenant, because nothing he sends is trusted for either.
 */
module.exports = function registerCourierEndpoints({ def, ApiError, couriers, sessions }) {
  const courierBody = (courier) => ({
    id: courier.id,
    name: courier.name,
    phone: courier.phone,
    commission_per_order: Number(courier.commission_per_order || 0),
    opening_balance: Number(courier.opening_balance || 0)
  });

  const tenantBody = (tenant) => ({ id: tenant.id, name: tenant.name, slug: tenant.slug });

  def({
    method: 'POST',
    path: '/courier/auth/login',
    tags: ['courier'],
    summary: 'Courier sign-in with the phone number and PIN the merchant gave him',
    auth: 'public',
    body: { phone: 'string', pin: 'string' },
    handler: async (ctx) => {
      const result = await couriers.login({ phone: ctx.body.phone, pin: ctx.body.pin, req: ctx.req, res: ctx.res });
      if (!result.ok) {
        throw new ApiError(
          result.reason === 'rate_limited' ? 429 : 401,
          result.reason,
          result.message.en,
          result.message.ar
        );
      }
      return { status: 200, body: { courier: courierBody(result.courier), tenant: tenantBody(result.tenant) } };
    }
  });

  def({
    method: 'POST',
    path: '/courier/auth/logout',
    tags: ['courier'],
    summary: 'End the courier session',
    auth: 'courier',
    csrf: true,
    handler: (ctx) => {
      couriers.logout(ctx.req, ctx.res);
      return { status: 200, body: { ok: true } };
    }
  });

  def({
    method: 'GET',
    path: '/courier/me',
    tags: ['courier'],
    summary: "The courier's day: what he holds now, what he delivered today and what he collected",
    auth: 'courier',
    handler: (ctx) => {
      const today = new Date().toISOString().slice(0, 10);
      const round = couriers.round({ tenantId: ctx.tenant.id, courierId: ctx.courier.id, date: today });
      const all = couriers.round({ tenantId: ctx.tenant.id, courierId: ctx.courier.id });
      return {
        status: 200,
        body: {
          courier: courierBody(round.courier),
          tenant: tenantBody(ctx.tenant),
          today: { date: today, counts: round.counts, money: round.money, delivered: round.shipments.filter((s) => s.status === 'delivered') },
          open: all.open,
          carried: all.counts
        }
      };
    }
  });

  def({
    method: 'GET',
    path: '/courier/shipments',
    tags: ['courier'],
    summary: 'Every parcel assigned to this courier, newest first',
    auth: 'courier',
    handler: (ctx) => ({
      status: 200,
      body: { shipments: couriers.mine({ tenantId: ctx.tenant.id, courierId: ctx.courier.id }) }
    })
  });

  def({
    method: 'POST',
    path: '/courier/shipments/:id/status',
    tags: ['courier'],
    summary: 'Mark one of his own parcels delivered, refused or postponed',
    auth: 'courier',
    csrf: true,
    body: { status: 'string', note: 'string', collected: 'number' },
    handler: (ctx) => {
      try {
        const shipment = couriers.setStatus({
          tenantId: ctx.tenant.id,
          courierId: ctx.courier.id,
          shipmentId: ctx.params.id,
          status: ctx.body.status,
          note: ctx.body.note,
          collected: ctx.body.collected,
          req: ctx.req
        });
        return { status: 200, body: { shipment } };
      } catch (err) {
        throw new ApiError(400, 'courier_status_failed', err.message, err.message);
      }
    }
  });

  def({
    method: 'GET',
    path: '/courier/money',
    tags: ['courier'],
    summary: 'What he collected, his commission and what he hands back',
    auth: 'courier',
    handler: (ctx) => {
      const round = couriers.round({ tenantId: ctx.tenant.id, courierId: ctx.courier.id });
      return {
        status: 200,
        body: {
          courier: courierBody(round.courier),
          money: round.money,
          counts: round.counts,
          delivered: round.shipments.filter((s) => s.status === 'delivered')
        }
      };
    }
  });
};
