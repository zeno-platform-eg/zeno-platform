-- The client door is a real door: a person who fills it in enters the queue the
-- Founder works from, instead of leaving a row that nothing acts on.
--
-- A client request is not a system request: the form asks for a name, a phone,
-- an email and nothing else, so the columns that only a system request has
-- (company, activity, requested system, city, a password) have to be able to say
-- "not asked" rather than carry a blank the Founder would read as an answer.
ALTER TABLE registration_requests ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'system';
ALTER TABLE registration_requests ALTER COLUMN company_name DROP NOT NULL;
ALTER TABLE registration_requests ALTER COLUMN business_activity DROP NOT NULL;
ALTER TABLE registration_requests ALTER COLUMN requested_system DROP NOT NULL;
ALTER TABLE registration_requests ALTER COLUMN city DROP NOT NULL;
ALTER TABLE registration_requests ALTER COLUMN password_hash DROP NOT NULL;
