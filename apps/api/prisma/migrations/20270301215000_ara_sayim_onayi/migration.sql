-- Ara sayımın onayı (docs/pos-8.md "Ara sayım"). Sayım kaydı değişmez; karar ayrı satırdır, satır yoksa karar verilmemiştir.
-- Var olan tabloda veri okunmaz, sütun değişmez. Yabancı anahtar için kısa kilit alınır: beklemek yerine yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE branches, pos_cash_movements IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kasa hareketleri tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_spot_count_decisions (
  -- Birincil anahtar sayımın kendisidir: bir sayıma ikinci karar yazılamaz.
  count_id uuid PRIMARY KEY REFERENCES pos_cash_movements(id) ON DELETE CASCADE,
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  decision text NOT NULL CONSTRAINT pos_spot_count_decisions_decision_check CHECK (decision IN ('APPROVED','REJECTED')),
  note text,
  by_member_id uuid NOT NULL,
  by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE
);
CREATE INDEX pos_spot_count_decisions_account_id_branch_id_idx ON pos_spot_count_decisions(account_id, branch_id);

ALTER TABLE pos_spot_count_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_spot_count_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_spot_count_decisions
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Uygulama rolünün yetkileri geçişten sonra ayrı bir adımda verilir; kasa hareketlerini kullanan roller burada da aynı yetkiyi alır.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'pos_cash_movements'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
      AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
    GROUP BY a.grantee
  LOOP
    EXECUTE format('GRANT %s ON pos_spot_count_decisions TO %s', g.privileges, g.role);
  END LOOP;
END $$;
