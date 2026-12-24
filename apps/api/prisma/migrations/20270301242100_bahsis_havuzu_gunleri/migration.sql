-- Bahşiş havuzunun ayırdığı şube günleri. Bir şubenin bir gününün bahşişi en çok bir havuza girer; kuralı anahtar korur.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches, bonus_shares IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Şube ve prim tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE bonus_share_tip_days (
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  business_date date NOT NULL,
  share_id uuid NOT NULL,
  -- Havuza giren net bahşiş (kuruş). Bahşişsiz gün de ayrılır: sonradan gelen bahşiş başka havuza geçmez.
  amount integer NOT NULL CHECK (amount >= 0),
  CONSTRAINT bonus_share_tip_days_pkey PRIMARY KEY (account_id, branch_id, business_date),
  CONSTRAINT bonus_share_tip_days_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT bonus_share_tip_days_branch_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT bonus_share_tip_days_share_fkey FOREIGN KEY (account_id, share_id) REFERENCES bonus_shares(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX bonus_share_tip_days_account_id_share_id_idx ON bonus_share_tip_days(account_id, share_id);
ALTER TABLE bonus_share_tip_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE bonus_share_tip_days FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON bonus_share_tip_days
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
