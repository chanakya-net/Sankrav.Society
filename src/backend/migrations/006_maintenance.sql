BEGIN;
SET LOCAL search_path TO society;

-- NULL means no amount has been set for the flat yet.
ALTER TABLE units ADD COLUMN monthly_maintenance numeric(10,2) CHECK (monthly_maintenance >= 0);
COMMIT;
