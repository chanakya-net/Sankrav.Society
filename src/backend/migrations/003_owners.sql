BEGIN;
SET LOCAL search_path TO society;

CREATE TABLE units (
    community uuid REFERENCES communities,
    unit_key varchar(40) CHECK (length(trim(unit_key)) > 0 AND unit_key = trim(unit_key)
        AND unit_key COLLATE "C" !~ '[a-z]'),
    number varchar(40) NOT NULL CHECK (length(trim(number)) > 0),
    PRIMARY KEY (community, unit_key)
);

CREATE TABLE owners (
    community uuid REFERENCES communities,
    id uuid DEFAULT gen_random_uuid(),
    name varchar(120) NOT NULL CHECK (length(trim(name)) > 0),
    mobile text NOT NULL CHECK (mobile ~ '^[+]91[0-9]{10}$'),
    email varchar(254) CHECK (length(trim(email)) > 0),
    PRIMARY KEY (community, id),
    UNIQUE NULLS NOT DISTINCT (community, mobile, name, email)
);

CREATE TABLE ownerships (
    community uuid,
    unit_key varchar(40),
    owner uuid NOT NULL,
    PRIMARY KEY (community, unit_key),
    FOREIGN KEY (community, unit_key) REFERENCES units,
    FOREIGN KEY (community, owner) REFERENCES owners
);

CREATE TABLE owner_receipts (
    community uuid REFERENCES communities,
    actor uuid REFERENCES society_login.links,
    request uuid,
    fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
    PRIMARY KEY (community, actor, request)
);

CREATE FUNCTION administers(id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT id = society.target_id() AND EXISTS (
        SELECT FROM society.roles r WHERE r.community = id
            AND r.actor = society.actor_id() AND r.role = 'Administrator')
$$;

ALTER TABLE units ENABLE ROW LEVEL SECURITY;
ALTER TABLE units FORCE ROW LEVEL SECURITY;
CREATE POLICY unit_admin ON units USING (society.administers(community));
ALTER TABLE owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE owners FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_admin ON owners USING (society.administers(community));
ALTER TABLE ownerships ENABLE ROW LEVEL SECURITY;
ALTER TABLE ownerships FORCE ROW LEVEL SECURITY;
CREATE POLICY ownership_admin ON ownerships USING (society.administers(community));
ALTER TABLE owner_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY batch_admin ON owner_receipts USING (actor = society.actor_id() AND society.administers(community));
COMMIT;
