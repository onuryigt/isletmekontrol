-- An order can arrive after its cancellation. Never store the upstream payload.
CREATE TABLE pos_marketplace_cancellations (
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('GETIR','TRENDYOL','YEMEKSEPETI','MIGROS')),
  remote_branch text NOT NULL CHECK (char_length(remote_branch) BETWEEN 1 AND 80),
  external_id text NOT NULL CHECK (char_length(external_id) BETWEEN 1 AND 100),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (account_id,branch_id,platform,remote_branch,external_id),
  FOREIGN KEY (account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE
);
ALTER TABLE pos_marketplace_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_marketplace_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_marketplace_cancellations
  USING (account_id=app_current_account_id()) WITH CHECK (account_id=app_current_account_id());
