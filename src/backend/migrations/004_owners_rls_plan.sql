BEGIN;
SET LOCAL search_path TO society;

ALTER POLICY unit_admin ON units
    USING (community = society.target_id() AND (SELECT society.administers(society.target_id())));

ALTER POLICY owner_admin ON owners
    USING (community = society.target_id() AND (SELECT society.administers(society.target_id())));

ALTER POLICY ownership_admin ON ownerships
    USING (community = society.target_id() AND (SELECT society.administers(society.target_id())));

ALTER POLICY batch_admin ON owner_receipts
    USING (actor = society.actor_id() AND community = society.target_id()
        AND (SELECT society.administers(society.target_id())));
COMMIT;
