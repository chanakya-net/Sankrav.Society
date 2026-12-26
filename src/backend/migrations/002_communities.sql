BEGIN;
CREATE SCHEMA society;
SET LOCAL search_path TO society;

CREATE TABLE communities (
    id uuid PRIMARY KEY,
    name varchar(120) NOT NULL CHECK (length(trim(name)) > 0),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE contacts (
    community uuid PRIMARY KEY REFERENCES communities,
    address varchar(500) NOT NULL CHECK (length(trim(address)) > 0),
    state_code text NOT NULL CHECK (state_code ~ '^IN-[A-Z]{2}$'),
    pin_code text NOT NULL CHECK (pin_code ~ '^[1-9][0-9]{5}$'),
    phone text NOT NULL CHECK (phone ~ '^[+]91[0-9]{10}$'),
    email varchar(254) NOT NULL CHECK (length(email) > 0)
);

CREATE TABLE memberships (
    community uuid REFERENCES communities,
    actor uuid REFERENCES society_login.links,
    PRIMARY KEY (community, actor)
);
CREATE INDEX ON memberships(actor, community);

CREATE TABLE roles (
    community uuid,
    actor uuid,
    role text CHECK (role IN ('Administrator', 'Owner', 'Renter')),
    PRIMARY KEY (community, actor, role),
    FOREIGN KEY (community, actor) REFERENCES memberships
);
CREATE INDEX ON roles(actor, community);

CREATE TABLE receipts (
    actor uuid REFERENCES society_login.links,
    request uuid,
    community uuid NOT NULL UNIQUE REFERENCES communities DEFERRABLE INITIALLY DEFERRED,
    fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
    created_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
    PRIMARY KEY (actor, request)
);

-- Every existing community must already have a unique reservation, including imported rows.
ALTER TABLE communities ADD FOREIGN KEY (id) REFERENCES receipts(community);

CREATE FUNCTION actor_id() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('society.actor', true), '')::uuid $$;
CREATE FUNCTION target_id() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('society.target', true), '')::uuid $$;

ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY own_receipt ON receipts FOR SELECT USING (actor = society.actor_id());
CREATE POLICY record_creation ON receipts FOR INSERT
    WITH CHECK (actor = society.actor_id() AND community = society.target_id());

-- Only a receipt inserted in this transaction can bootstrap the creator's access.
CREATE FUNCTION creating(target uuid) RETURNS boolean LANGUAGE sql STABLE
AS $$ SELECT target = society.target_id() AND EXISTS (
    SELECT FROM society.receipts WHERE community = target AND actor = society.actor_id()
        AND created_xid = pg_current_xact_id_if_assigned()) $$;

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
-- FOR SHARE needs UPDATE visibility. Reject every actual update.
CREATE POLICY lock_own ON memberships FOR UPDATE
    USING (actor = society.actor_id() AND community = society.target_id()) WITH CHECK (false);
CREATE POLICY own_membership ON memberships FOR SELECT
    USING (actor = society.actor_id() AND (society.target_id() IS NULL OR community = society.target_id()));
CREATE POLICY join_new ON memberships FOR INSERT WITH CHECK (actor = society.actor_id() AND society.creating(community));

ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
-- FOR SHARE needs UPDATE visibility. Reject every actual update.
CREATE POLICY lock_own ON roles FOR UPDATE
    USING (actor = society.actor_id() AND community = society.target_id()) WITH CHECK (false);
CREATE POLICY own_role ON roles FOR SELECT
    USING (actor = society.actor_id() AND (society.target_id() IS NULL OR community = society.target_id()));
CREATE POLICY administer_new ON roles FOR INSERT
    WITH CHECK (actor = society.actor_id() AND role = 'Administrator' AND society.creating(community));

ALTER TABLE communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE communities FORCE ROW LEVEL SECURITY;
CREATE POLICY discover ON communities FOR SELECT USING (
    EXISTS (SELECT FROM society.memberships m WHERE m.community = id AND m.actor = society.actor_id()));
CREATE POLICY register ON communities FOR INSERT WITH CHECK (society.creating(id));
CREATE POLICY rename ON communities FOR UPDATE USING (id = society.target_id() AND EXISTS (
    SELECT FROM society.roles r WHERE r.community = id AND r.actor = society.actor_id() AND r.role = 'Administrator'));

ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts FORCE ROW LEVEL SECURITY;
CREATE POLICY initial_contact ON contacts FOR INSERT WITH CHECK (society.creating(community));

CREATE VIEW directory WITH (security_invoker = true) AS
    SELECT c.id, c.name, c.version,
        coalesce(array_agg(r.role ORDER BY r.role) FILTER (WHERE r.role IS NOT NULL), '{}'::text[]) AS roles
    FROM society.communities c
    JOIN society.memberships m ON m.community = c.id
    LEFT JOIN society.roles r ON r.community = m.community AND r.actor = m.actor
    WHERE m.actor = society.actor_id()
    GROUP BY c.id;
COMMIT;
