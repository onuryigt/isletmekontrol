-- Kaydedilmeden kapatılan kasa işlemleri (docs/sozlesme/fissiz-iade.md): kimlik kalıcı kapanır, günlüğün ömrüne bağlı değildir.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir, satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Hesap tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_closed_operations (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  client_op_id uuid NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, client_op_id)
);
ALTER TABLE pos_closed_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_closed_operations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_closed_operations
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
