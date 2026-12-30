-- Asistanda daha çok düşünme derinliği; model sırasında satır adı ve derinliği; kendi anahtarda görev başına derinlik.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ai_conversations, ai_settings, ai_own_keys IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Asistan tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE ai_conversations DROP CONSTRAINT ai_conversations_effort_check;
-- Yeni kural eskisini kapsar: var olan satırlar geçerlidir, uzun tarama gerekmez.
ALTER TABLE ai_conversations ADD CONSTRAINT ai_conversations_effort_check
  CHECK (effort IN ('off','low','medium','high','xhigh','max')) NOT VALID;
ALTER TABLE ai_settings ADD COLUMN model_rows jsonb NOT NULL DEFAULT '{}';
ALTER TABLE ai_own_keys ADD COLUMN task_efforts jsonb NOT NULL DEFAULT '{}';
