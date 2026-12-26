BEGIN;
CREATE SCHEMA society_login;
SET LOCAL search_path TO society_login;
CREATE TABLE attempts (
    hash text PRIMARY KEY, payload text NOT NULL, stage smallint NOT NULL DEFAULT 0 CHECK (stage BETWEEN 0 AND 2),
    expires timestamptz NOT NULL
);
CREATE INDEX ON attempts(expires);
CREATE TABLE links (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer text NOT NULL, subject text NOT NULL, UNIQUE (issuer, subject)
);
CREATE TABLE sessions (
    hash text PRIMARY KEY, link uuid NOT NULL REFERENCES links(id), sid text NOT NULL,
    revision bigint NOT NULL, auth_time bigint NOT NULL, evaluated timestamptz NOT NULL,
    expires timestamptz NOT NULL, revoked boolean NOT NULL DEFAULT false
);
CREATE INDEX ON sessions(sid);
CREATE INDEX ON sessions(link);
CREATE INDEX ON sessions(expires);
CREATE TABLE inbox (
    source text NOT NULL, id text NOT NULL, digest text NOT NULL, position bigint UNIQUE,
    PRIMARY KEY (source, id),
    CHECK ((source='event' AND position IS NOT NULL AND position>0) OR (source='logout' AND position IS NULL))
);
CREATE TABLE blocks (
    subject text, sid text, through_time bigint, below_revision bigint,
    CHECK (subject IS NOT NULL OR sid IS NOT NULL),
    UNIQUE NULLS NOT DISTINCT (subject,sid)
);
CREATE INDEX ON blocks(subject) WHERE subject IS NOT NULL;
CREATE INDEX ON blocks(sid) WHERE sid IS NOT NULL;
CREATE TABLE signals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), link uuid NOT NULL UNIQUE REFERENCES links(id),
    due timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON signals(due);
CREATE TABLE progress (singleton boolean PRIMARY KEY CHECK (singleton), position bigint NOT NULL);
INSERT INTO progress VALUES (true, 0);
COMMIT;
