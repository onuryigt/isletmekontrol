-- Şubenin merkeze ürün önerisi (docs/sozlesme/merkez-degisiklik-bildirimi.md).
-- Öneri katalogdan ayrı durur: onaylanana kadar hiçbir satış yolu onu göremez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses, branches, pos_menu_categories, pos_menu_items IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Şube ve katalog tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_item_proposals (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN')),
  name varchar(120) NOT NULL,
  -- Katalogdaki ürün anahtarının aynısı: aynı ürün iki kez önerilmez.
  product_key text NOT NULL,
  price integer NOT NULL CHECK (price >= 0),
  tax_rate_bp integer NOT NULL,
  menu_category_id uuid,
  code varchar(30),
  barcode varchar(40),
  description varchar(1000),
  note varchar(500),
  reject_reason varchar(300),
  item_id uuid,
  proposed_by_id uuid,
  proposed_by_name text,
  decided_by_id uuid,
  decided_by_name text,
  decided_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT pos_item_proposals_reason_check CHECK (status <> 'REJECTED' OR reject_reason IS NOT NULL),
  CONSTRAINT pos_item_proposals_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_item_proposals_business_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_item_proposals_branch_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_item_proposals_category_fkey FOREIGN KEY (menu_category_id) REFERENCES pos_menu_categories(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT pos_item_proposals_item_fkey FOREIGN KEY (item_id) REFERENCES pos_menu_items(id) ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_item_proposals_pending_key ON pos_item_proposals(account_id, branch_id, product_key) WHERE status = 'PENDING';
CREATE INDEX pos_item_proposals_account_id_business_id_status_created_at_idx ON pos_item_proposals(account_id, business_id, status, created_at);
CREATE INDEX pos_item_proposals_menu_category_id_idx ON pos_item_proposals(menu_category_id);
CREATE INDEX pos_item_proposals_item_id_idx ON pos_item_proposals(item_id);
ALTER TABLE pos_item_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_item_proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_item_proposals
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
