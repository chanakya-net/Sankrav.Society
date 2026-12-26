\set ON_ERROR_STOP on
BEGIN;
UPDATE society_login.signals SET attempts=0, parked=false, due=now()
WHERE id=:'signal_id'::uuid AND parked
RETURNING id \gset resumed_
COMMIT;
