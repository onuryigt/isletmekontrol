ALTER TABLE pos_tax_offices ADD COLUMN code TEXT;

CREATE TABLE pos_fiscal_buyers (
  account_id UUID NOT NULL,
  business_id UUID NOT NULL,
  tax_id TEXT NOT NULL,
  details JSONB NOT NULL,
  updated_at TIMESTAMP(3) NOT NULL,
  PRIMARY KEY (account_id, business_id, tax_id),
  FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE
);
ALTER TABLE pos_fiscal_buyers ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_fiscal_buyers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_fiscal_buyers
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
