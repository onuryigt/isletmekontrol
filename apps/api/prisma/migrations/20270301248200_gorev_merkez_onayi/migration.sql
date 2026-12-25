-- Merkez onayı isteyen görev (isletme-90). Yalnız sütun ekler; varsayılanlı sütun tabloyu yeniden yazmaz.
-- Bekleyen görevin durumu OPEN kalır, submitted_at doludur: durumu bilmeyen eski ekran ve kasa aynen çalışır.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE tasks IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Görev tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE tasks
  ADD COLUMN approval_required boolean NOT NULL DEFAULT false,
  ADD COLUMN submitted_at timestamp(3),
  ADD COLUMN submitted_by_id uuid,
  ADD COLUMN approved_at timestamp(3),
  ADD COLUMN approved_by_id uuid,
  ADD COLUMN returned_at timestamp(3),
  ADD COLUMN returned_by_id uuid,
  ADD COLUMN return_reason text;
