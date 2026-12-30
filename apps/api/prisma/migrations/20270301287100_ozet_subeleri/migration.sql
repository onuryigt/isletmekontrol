-- Günlük asistan özetine eklenen şubeler ve bildirimin hangi şubelerin cirosunu taşıdığı.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE notification_preferences, notifications, notification_outbox IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Bildirim tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE notification_preferences ADD COLUMN assistant_brief_more_branch_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE notifications ADD COLUMN scope_branch_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE notification_outbox ADD COLUMN scope_branch_ids uuid[] NOT NULL DEFAULT '{}';
