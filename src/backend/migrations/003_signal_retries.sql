ALTER TABLE society_login.signals
    ADD COLUMN attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN parked boolean NOT NULL DEFAULT false;
