-- Veri API'si anahtarına dört yeni yazma izni: müşteri, paket siparişi, adisyon ve adisyon kapatma.
-- Var olan anahtarların grubu değişmez; bu uçlar yalnız grubu açıkça taşıyan anahtara açılır.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE api_keys IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'API anahtarları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Yalnız genişler: var olan satırlar kuralı zaten sağlar, tablo taranmaz.
ALTER TABLE api_keys
  DROP CONSTRAINT api_keys_data_groups_check,
  ADD CONSTRAINT api_keys_data_groups_check CHECK (data_groups <@ ARRAY['SALES','STAFF','STOCK','CATALOG','CATALOG_WRITE','CUSTOMERS_WRITE','ORDERS_WRITE','TICKETS_WRITE','TICKETS_PAY']) NOT VALID;
