-- Tanımlı indirimde kategoriye göre oran, şube seçimi ve ad çevirisi. Boş değerler: bugünkü davranış.
-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir, açık satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_discounts IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'İndirim türleri kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_discounts
  ADD COLUMN branch_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  ADD COLUMN category_rates jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN name_i18n jsonb;
