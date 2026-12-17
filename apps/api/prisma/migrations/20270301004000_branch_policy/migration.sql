-- Sparse opt-outs only. A branch cannot grant rights or change the subscription.
CREATE TABLE branch_module_policies (
  account_id uuid NOT NULL, branch_id uuid NOT NULL, blocked text[] NOT NULL DEFAULT '{}',
  revision int NOT NULL CHECK(revision>0), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(account_id,branch_id),
  FOREIGN KEY(account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE branch_module_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE branch_module_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON branch_module_policies USING (account_id=app_current_account_id())
  WITH CHECK(account_id=app_current_account_id());
