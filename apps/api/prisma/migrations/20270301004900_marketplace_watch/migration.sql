-- Bounded to one row per branch/channel, independent of staff or terminal count.
CREATE TABLE pos_marketplace_watch (
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('GETIR','TRENDYOL','YEMEKSEPETI','MIGROS')),
  next_poll_at timestamptz NOT NULL,
  PRIMARY KEY (account_id,branch_id,platform),
  FOREIGN KEY (account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE
);
ALTER TABLE pos_marketplace_watch ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_marketplace_watch FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_marketplace_watch
  USING (account_id=app_current_account_id()) WITH CHECK (account_id=app_current_account_id());
