-- Çağrı kaydı hesap genelinde tarihe göre süzülür. Yalnız hesaba bakan eski dizin
-- bunun ilk sütunudur; çağrı yazan kayıt iki dizini birden güncellemesin diye kalkar.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ai_connection_calls IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Asistan çağrı kaydı kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE INDEX ai_connection_calls_account_id_created_at_idx ON ai_connection_calls(account_id, created_at);
DROP INDEX ai_connection_calls_account_id_idx;
