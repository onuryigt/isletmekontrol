-- A·S-06. Pazartesiden pazara şube başına yedi sınır. 0 o günü serbest bırakır.
CREATE TABLE pos_daily_limits (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  branch_id UUID NOT NULL,
  item_id UUID NOT NULL,
  limits INTEGER[] NOT NULL CHECK (cardinality(limits) = 7 AND 0 <= ALL(limits) AND 99999 >= ALL(limits)),
  PRIMARY KEY (branch_id, item_id),
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (account_id, item_id) REFERENCES pos_menu_items(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pos_daily_limits_account_id_idx ON pos_daily_limits(account_id);
ALTER TABLE pos_daily_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_daily_limits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_daily_limits
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE INDEX pos_ticket_lines_account_id_menu_item_id_created_at_idx
  ON pos_ticket_lines(account_id, menu_item_id, created_at);
