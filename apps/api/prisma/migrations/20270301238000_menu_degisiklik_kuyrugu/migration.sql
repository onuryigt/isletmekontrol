-- Menü ve fiyat değişikliği bildirimi: işi yapan işlem değişikliği buraya yazar, zamanlayıcı özetleyip siler
-- (docs/sozlesme/merkez-degisiklik-bildirimi.md). Yalnız yeni tablo ekler; bağlı tabloların kilidi kısa beklenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Hesap ve işletme tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_menu_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  -- Aynı işin satırları aynı kümededir; her küme tek bildirim olur.
  batch text NOT NULL,
  -- Tek tek düzenleme: aynı kişinin art arda kayıtları kısa süre biriktirilir.
  single boolean NOT NULL,
  scheduled boolean NOT NULL DEFAULT false,
  actor_id uuid,
  actor_name text,
  reason text,
  branch_ids uuid[] NOT NULL,
  -- [sıra, ürün, kanal|null, önceki fiyat|null, yeni fiyat|null]; null fiyat: o şubede satışta değil.
  changes jsonb NOT NULL,
  -- Bir yazımın bütün satırlarında aynıdır; satırlar arası sırayı `changes` içindeki sıra numarası verir.
  created_at timestamp(6) NOT NULL DEFAULT (statement_timestamp() AT TIME ZONE 'UTC'),
  CONSTRAINT pos_menu_changes_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_menu_changes_business_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pos_menu_changes_account_id_business_id_batch_idx ON pos_menu_changes(account_id, business_id, batch);
ALTER TABLE pos_menu_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_menu_changes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_menu_changes
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcı bütün hesapları gezer; yalnız kimlikleri görür. Toplu iş hemen, tek tek düzenleme kişi durunca ya da en geç `oldest` anında hazırdır.
CREATE FUNCTION pos_menu_changes_due(quiet timestamp, oldest timestamp, max_rows integer)
  RETURNS TABLE (account_id uuid, business_id uuid, batch text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT c.account_id, c.business_id, c.batch FROM pos_menu_changes c
    GROUP BY c.account_id, c.business_id, c.batch
    HAVING NOT bool_and(c.single) OR max(c.created_at) <= quiet OR min(c.created_at) <= oldest
    ORDER BY min(c.created_at)
    LIMIT max_rows
  $$;
REVOKE ALL ON FUNCTION pos_menu_changes_due(timestamp, timestamp, integer) FROM PUBLIC;
