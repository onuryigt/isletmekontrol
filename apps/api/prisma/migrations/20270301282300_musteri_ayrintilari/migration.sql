-- Müşteri kodu ile şifreli e-posta, cinsiyet ve ek alanlar. Alanlar boş açılır; eski sürüm onları görmeden çalışır.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir, açık satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_customers IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Müşteri tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_customers
  ADD COLUMN code text,
  ADD COLUMN details_cipher text;
CREATE UNIQUE INDEX pos_customers_branch_id_code_key ON pos_customers(branch_id, code) WHERE code IS NOT NULL;
