BEGIN;
SET LOCAL search_path TO society;

ALTER TABLE ownerships DROP CONSTRAINT ownerships_community_unit_key_fkey;
ALTER TABLE units ALTER COLUMN unit_key TYPE varchar(40) COLLATE "C";
ALTER TABLE ownerships ALTER COLUMN unit_key TYPE varchar(40) COLLATE "C";
ALTER TABLE ownerships
    ADD CONSTRAINT ownerships_community_unit_key_fkey
    FOREIGN KEY (community, unit_key) REFERENCES units (community, unit_key);
COMMIT;
