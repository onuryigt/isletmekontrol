-- Toplu okumada CSV ve metin fatura: okuma yolu 'TEXT' olabilir. Yeni kural eskisini kapsar; var olan satır değişmez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE invoice_read_items IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Okunan belgeler tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE invoice_read_items DROP CONSTRAINT invoice_read_items_via_check;
ALTER TABLE invoice_read_items ADD CONSTRAINT invoice_read_items_via_check CHECK (via IS NULL OR via IN ('XML', 'READER', 'TEXT'));
