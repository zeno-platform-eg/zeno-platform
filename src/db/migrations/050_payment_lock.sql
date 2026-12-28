-- A payment lock with a date.
--
-- When a customer owes money the Founder can close the workspace until a date he
-- chooses, instead of suspending the account outright: the door is locked, the
-- data stays, and the merchant is told why and until when. The lock lifts by
-- itself when the date passes; nothing has to be undone by hand.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS payment_lock_until text;
