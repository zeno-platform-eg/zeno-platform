-- The owner of a tenant holds every action inside it.
--
-- His role is seeded once, in 002, and every permission key added since then was
-- written to the catalogue and enforced on the route without ever reaching his
-- role. The result is an owner whose screens say he may do nothing: the sidebar
-- is built from his permission set, so a tenant on a healthy trial showed him two
-- entries while every button behind them still worked. This grants the whole
-- tenant catalogue to the owner role and keeps doing so for keys added later,
-- because it is derived from the catalogue rather than listed by hand.
INSERT INTO role_permissions (role_key, permission_key)
SELECT 'owner', key FROM permissions WHERE scope = 'tenant'
ON CONFLICT DO NOTHING;
