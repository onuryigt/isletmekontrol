-- Kampanyada müşteri başına sınır (docs/pos-4b.md "Kullanım hakkı").
-- Boş: sınır yok, bugünkü davranış. Gün boşsa müşteri başına tek sefer, doluysa son N günde.
-- Kasa bu tabloyu her satışta okur: kilit kısa beklenir, alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_promotions IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kampanya tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_promotions
  ADD COLUMN customer_limit integer CONSTRAINT pos_promotions_customer_limit_check CHECK (customer_limit >= 1),
  ADD COLUMN customer_limit_days integer CONSTRAINT pos_promotions_customer_limit_days_check CHECK (customer_limit_days >= 1);
