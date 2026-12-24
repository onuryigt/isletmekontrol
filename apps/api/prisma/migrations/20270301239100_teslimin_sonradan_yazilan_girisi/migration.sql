-- Mal faturayla girdiği için teslimde atlanan miktar, fatura iptal edilince ya da bağı kalkınca teslim adına stoğa yazılır.
-- Teslimin ilk girişi stock_entry_id'de kalır; sonradan yazılanlar burada durur. Yalnız ekler.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE purchase_receipts IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Teslim tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;
ALTER TABLE purchase_receipts ADD COLUMN late_entry_ids uuid[] NOT NULL DEFAULT '{}';
