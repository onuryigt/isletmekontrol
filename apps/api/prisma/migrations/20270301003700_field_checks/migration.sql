CREATE TABLE pos_field_checks (
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  task text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','passed','failed','unused')),
  revision integer NOT NULL CHECK (revision > 0),
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (account_id,branch_id,task),
  FOREIGN KEY (account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE
);
ALTER TABLE pos_field_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_field_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_field_checks USING (account_id=app_current_account_id())
  WITH CHECK (account_id=app_current_account_id());
