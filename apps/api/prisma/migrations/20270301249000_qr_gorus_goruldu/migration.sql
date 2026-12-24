-- QR görüşü kim tarafından ne zaman görüldü; misafir yanıtını değiştirirse `changed_at` yazılır (isletme-43).
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_qr_feedback IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'QR görüşleri kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_qr_feedback
  ADD COLUMN seen_at TIMESTAMP(3),
  ADD COLUMN seen_by_id UUID,
  ADD COLUMN seen_by_name TEXT,
  ADD COLUMN changed_at TIMESTAMP(3);
