ALTER TABLE pos_ops_policies ADD COLUMN loyalty_rules JSONB, ADD COLUMN qr_top_up BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE pos_tickets ADD COLUMN loyalty_snapshot JSONB;
ALTER TABLE pos_staff_points ADD COLUMN drink_item_id UUID, ADD COLUMN drink_date DATE;
ALTER TABLE pos_staff_point_txs ADD COLUMN drink_item_id UUID;

CREATE TABLE pos_balance_requests (
  id UUID PRIMARY KEY, account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  business_id UUID NOT NULL, branch_id UUID NOT NULL, party_id UUID NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0), status TEXT NOT NULL DEFAULT 'PENDING',
  expires_at TIMESTAMP(3) NOT NULL
);
CREATE INDEX pos_balance_requests_account_id_expires_at_idx ON pos_balance_requests(account_id, expires_at);
ALTER TABLE pos_balance_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_balance_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_balance_requests USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE pos_member_wallets (
  account_id UUID NOT NULL, member_id UUID NOT NULL,
  email TEXT, verified_at TIMESTAMP(3), consent_at TIMESTAMP(3), created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(account_id, member_id),
  FOREIGN KEY(account_id, member_id) REFERENCES loyalty_members(account_id,id) ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE pos_member_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_member_wallets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_member_wallets USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE FUNCTION pos_forget_wallet() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM pos_member_wallets WHERE account_id = NEW.account_id AND member_id = NEW.id;
  RETURN NEW;
END $$;
CREATE TRIGGER pos_forget_wallet AFTER UPDATE OF deleted_at ON loyalty_members
  FOR EACH ROW WHEN (NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION pos_forget_wallet();
ALTER TABLE pos_staff_purchases ADD COLUMN approved_points INTEGER;

CREATE TABLE pos_loyalty_rejections (
  account_id UUID NOT NULL, client_op_id UUID NOT NULL, member_id UUID NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(account_id, client_op_id),
  FOREIGN KEY(account_id, member_id) REFERENCES loyalty_members(account_id,id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pos_loyalty_rejections_account_id_member_id_created_at_idx ON pos_loyalty_rejections(account_id,member_id,created_at);
ALTER TABLE pos_loyalty_rejections ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_loyalty_rejections FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_loyalty_rejections USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
