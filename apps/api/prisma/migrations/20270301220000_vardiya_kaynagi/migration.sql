-- Vardiyanın kaynağı, planı hazırlayan ve yayınlayan. Yalnız boş sütun ekler; eski kayıtlar boş kalır.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
CREATE TYPE "ShiftSource" AS ENUM ('MANUAL', 'SUGGESTION', 'TEMPLATE', 'COPY', 'OPEN_SHIFT', 'FIXED');

DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE shifts, shift_drafts IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Vardiya tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE shifts
  ADD COLUMN source "ShiftSource",
  ADD COLUMN proposed_by_id uuid,
  ADD COLUMN approved_by_id uuid;
ALTER TABLE shift_drafts ADD COLUMN source "ShiftSource";
