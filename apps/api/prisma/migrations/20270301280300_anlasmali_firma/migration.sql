-- Anlaşmalı şirket: en çok çalışan, öğün başına en yüksek karşılama, puan anahtarı; çalışanda e-posta ve rol.
-- Yalnız ekler; boş sınır eskisi gibi sınırsızdır, puan varsayılanı bugünkü davranıştır.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE corporate_companies, corporate_employees IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Anlaşmalı şirket tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE corporate_companies
  ADD COLUMN max_employees integer CONSTRAINT corporate_companies_max_employees_check CHECK (max_employees > 0),
  ADD COLUMN max_per_meal integer CONSTRAINT corporate_companies_max_per_meal_check CHECK (max_per_meal > 0),
  ADD COLUMN earn_points boolean NOT NULL DEFAULT true;

ALTER TABLE corporate_employees
  ADD COLUMN email text,
  ADD COLUMN role text NOT NULL DEFAULT 'EMPLOYEE' CONSTRAINT corporate_employees_role_check CHECK (role IN ('EMPLOYEE', 'MANAGER'));
