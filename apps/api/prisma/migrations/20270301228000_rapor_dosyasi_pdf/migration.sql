-- Rapor dosyası ve abonelikteki rapor PDF olarak da hazırlanır. Kural yalnız
-- genişler, satır değişmez; kilit kısa beklenir, alınamazsa yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE report_files, report_subscriptions IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Rapor tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE report_files
  DROP CONSTRAINT report_files_format_check,
  ADD CONSTRAINT report_files_format_check CHECK (format IN ('csv', 'xlsx', 'pdf')) NOT VALID;

ALTER TABLE report_subscriptions
  DROP CONSTRAINT report_subscriptions_report_check,
  ADD CONSTRAINT report_subscriptions_report_check CHECK ((report_slug IS NULL) = (report_format IS NULL) AND (report_format IS NULL OR report_format IN ('csv', 'xlsx', 'pdf'))) NOT VALID;
