-- Fatura formundan başlatılan okuma arka planda sürer: partinin formdan geldiği ve
-- belgeyi okuyacak modelin seçimi saklanır (sunucu yeniden başlarsa aynı modelle okunur).
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE invoice_read_batches, invoice_read_items IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Fatura okuma tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE invoice_read_batches ADD COLUMN from_form BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE invoice_read_items ADD COLUMN read_model TEXT;
