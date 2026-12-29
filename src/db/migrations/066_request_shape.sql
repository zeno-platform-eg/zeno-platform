-- The shape of a request belongs in the schema, not only in the service that
-- writes it. A client request carries a person: a name, a phone, an email. A
-- system request carries a company: the five columns the client form never asks
-- for. With this constraint a future path that forgets to validate cannot write
-- half a request and leave the Founder to discover it on the approval screen.
ALTER TABLE registration_requests DROP CONSTRAINT IF EXISTS registration_requests_kind_shape;
ALTER TABLE registration_requests
  ADD CONSTRAINT registration_requests_kind_shape CHECK (
    (kind = 'client' AND full_name IS NOT NULL AND phone IS NOT NULL AND email IS NOT NULL)
    OR
    (kind = 'system'
      AND company_name IS NOT NULL
      AND business_activity IS NOT NULL
      AND requested_system IS NOT NULL
      AND city IS NOT NULL
      AND password_hash IS NOT NULL)
  );
