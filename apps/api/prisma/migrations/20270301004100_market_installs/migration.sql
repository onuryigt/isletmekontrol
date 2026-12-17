-- Tenant-local declarations only. No credentials, binaries or remote addresses.
CREATE TABLE market_installations (
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  integration_key text NOT NULL CHECK (integration_key ~ '^[A-Za-z][A-Za-z0-9_-]{0,79}$'),
  version text NOT NULL CHECK (version ~ '^[0-9]{1,6}[.][0-9]{1,6}[.][0-9]{1,6}$'),
  previous_version text CHECK (previous_version ~ '^[0-9]{1,6}[.][0-9]{1,6}[.][0-9]{1,6}$' AND previous_version <> version),
  enabled boolean NOT NULL,
  revision int NOT NULL CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (account_id, branch_id, integration_key),
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE market_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE market_installations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON market_installations
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
