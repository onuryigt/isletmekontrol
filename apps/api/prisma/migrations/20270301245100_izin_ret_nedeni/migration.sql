-- Hesap isterse izin talebi nedensiz reddedilemez (docs/sozlesme/vardiya-kurallari-ve-bolum.md).
-- Varsayılan bugünkü davranıştır: neden isteğe bağlı. Sabit varsayılanlı sütun satırları yeniden yazmaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE leave_policies IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'İzin ayarları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE leave_policies ADD COLUMN reject_reason_required boolean NOT NULL DEFAULT false;
