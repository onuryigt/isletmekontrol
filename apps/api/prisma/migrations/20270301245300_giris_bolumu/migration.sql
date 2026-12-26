-- Giriş kaydının bölümü. Boş sütun satırları yeniden yazmaz; bağ var olan (tamamı boş) satırları denetlemez.
-- Kısmi dizin yalnız bölümü seçilmiş kayıtları tutar: bugün boştur, bölüm silinirken kayıt taranmaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE departments, attendance_records IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Giriş-çıkış kayıtları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE attendance_records ADD COLUMN department_id uuid;
ALTER TABLE attendance_records ADD CONSTRAINT attendance_records_department_id_fkey
  FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
CREATE INDEX attendance_records_department_id_idx ON attendance_records(department_id) WHERE department_id IS NOT NULL;
