-- Gelir merkezi: şube içinde bar, bahçe gibi ayrı satış yeri (docs/sozlesme/gelir-merkezi.md). Merkez açılmadıkça hiçbir şey değişmez.
CREATE TABLE pos_revenue_centers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (account_id, id),
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE
);
CREATE INDEX pos_revenue_centers_branch_id_idx ON pos_revenue_centers(branch_id);
ALTER TABLE pos_revenue_centers ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_revenue_centers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_revenue_centers
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir, satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_areas, pos_terminals, pos_tickets IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Satış tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_areas ADD COLUMN revenue_center_id uuid,
  ADD CONSTRAINT pos_areas_revenue_center_fkey FOREIGN KEY (account_id, revenue_center_id)
    REFERENCES pos_revenue_centers(account_id, id) ON DELETE SET NULL (revenue_center_id);
ALTER TABLE pos_terminals ADD COLUMN revenue_center_id uuid,
  ADD CONSTRAINT pos_terminals_revenue_center_fkey FOREIGN KEY (account_id, revenue_center_id)
    REFERENCES pos_revenue_centers(account_id, id) ON DELETE SET NULL (revenue_center_id);
-- Merkez silinmez, arşivlenir; büyük tabloyu taramamak için bağ kuralı konmaz.
ALTER TABLE pos_tickets ADD COLUMN revenue_center_id uuid;

-- Adisyonun merkezi: masanın bölümününki, yoksa adisyonu açan cihazınki. Açılışta ve açık adisyon masa değiştirince
-- yazılır; ayar sonradan değişse de geçmiş satışın merkezi değişmez. Adisyon açan bütün yollar aynı kuraldan geçer.
CREATE FUNCTION pos_ticket_revenue_center() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.table_id IS NOT DISTINCT FROM OLD.table_id OR OLD.status <> 'OPEN') THEN RETURN NEW; END IF;
  NEW.revenue_center_id := coalesce(
    (SELECT a.revenue_center_id FROM pos_tables t JOIN pos_areas a ON a.account_id = t.account_id AND a.id = t.area_id
      WHERE t.account_id = NEW.account_id AND t.id = NEW.table_id),
    (SELECT d.revenue_center_id FROM pos_terminals d WHERE d.account_id = NEW.account_id AND d.id = NEW.terminal_id));
  RETURN NEW;
END $$;
CREATE TRIGGER pos_ticket_revenue_center BEFORE INSERT OR UPDATE OF table_id ON pos_tickets
  FOR EACH ROW EXECUTE FUNCTION pos_ticket_revenue_center();
