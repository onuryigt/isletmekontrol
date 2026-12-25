-- Fotoğraf ya da PDF ile sorulan asistan sorusu, arka plan işinin kendisidir.
-- Dosya saklanmaz: yalnız türü, yeniden denemede aynı dosya mı diye bakılan
-- özeti ve kişinin onayladığı en yüksek kredi yazılır.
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
  ADD COLUMN file_type varchar(20),
  ADD COLUMN file_hash char(64),
  ADD COLUMN approved_credits integer,
  ADD CONSTRAINT ai_runs_file_check CHECK (num_nonnulls(file_type, file_hash, approved_credits) IN (0, 3)),
  ADD CONSTRAINT ai_runs_approved_check CHECK (approved_credits >= 0);
