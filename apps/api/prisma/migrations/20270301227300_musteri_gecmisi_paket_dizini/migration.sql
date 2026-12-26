-- Müşterinin paket siparişleri dizinden bulunur; dizinsiz her kart açılışı şubenin bütün siparişlerini okur.
-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir, açık satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_deliveries IN SHARE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Paket siparişleri kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE INDEX pos_deliveries_branch_id_customer_id_idx ON pos_deliveries(branch_id, customer_id) WHERE customer_id IS NOT NULL;
