-- Haftalık çalışma sınırı aşılınca vardiya uyarıyla yazılır ya da hiç yazılmaz (docs/sozlesme/vardiya-kurallari-ve-bolum.md).
-- Varsayılan bugünkü davranıştır: uyarı. Sabit varsayılanlı sütun satırları yeniden yazmaz; kilit kısa beklenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE planning_rules IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Planlama kuralları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE planning_rules ADD COLUMN weekly_mode "PlanningRuleMode" NOT NULL DEFAULT 'WARN';
