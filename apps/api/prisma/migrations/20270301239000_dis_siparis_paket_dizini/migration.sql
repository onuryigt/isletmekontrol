-- Raporlar fişin platformunu paketin dış siparişinden okur; dizin yokken her paket için şubenin bütün
-- dış siparişleri taranıyordu. Paket silinince çalışan yabancı anahtar da aynı dizini kullanır.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_external_orders IN SHARE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Dış sipariş tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE INDEX pos_external_orders_account_id_delivery_id_idx ON pos_external_orders (account_id, delivery_id);
