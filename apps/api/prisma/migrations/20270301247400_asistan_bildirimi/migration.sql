-- Arka planda biten asistan yanıtının bildirimi: sohbeti kapatan kişiye bir kez gider.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ai_runs IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Asistan tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE ai_runs
  -- Sonuç henüz ne görüldü ne bildirildi.
  ADD COLUMN notice_pending boolean NOT NULL DEFAULT false,
  -- Durumu en son ne zaman bekleyen ekran sordu.
  ADD COLUMN watched_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX ai_runs_notice_pending ON ai_runs(account_id) WHERE notice_pending;

-- Zamanlayıcı, bildirimi bekleyen biten işleri de toplar.
CREATE OR REPLACE FUNCTION ai_run_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT DISTINCT account_id FROM ai_runs WHERE notice_pending OR status IN ('PENDING','RUNNING') $$;
