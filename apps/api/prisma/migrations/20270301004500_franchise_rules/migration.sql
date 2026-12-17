-- Null branch identifies a tenant default. Null settings keep the revision on reset.
CREATE TABLE franchise_module_rules (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  branch_id uuid,
  module text NOT NULL CHECK (module ~ '^[A-Z][A-Z_]{1,39}$'),
  payer text CHECK (payer IN ('MASTER','BRANCH')),
  approval_required boolean,
  allowed boolean,
  revision integer NOT NULL CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (num_nonnulls(payer, approval_required, allowed) IN (0, 3)),
  FOREIGN KEY (account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX franchise_default_uq ON franchise_module_rules(account_id,module) WHERE branch_id IS NULL;
CREATE UNIQUE INDEX franchise_branch_uq ON franchise_module_rules(account_id,branch_id,module) WHERE branch_id IS NOT NULL;
ALTER TABLE franchise_module_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE franchise_module_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON franchise_module_rules
  USING (account_id=app_current_account_id()) WITH CHECK (account_id=app_current_account_id());
