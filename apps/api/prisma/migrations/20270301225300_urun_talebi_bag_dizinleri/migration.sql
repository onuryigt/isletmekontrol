-- Talebin kalanı ve birleşen talepler kaynağından aranır (geri alma, ayrıntı, hesap silme): dizinsiz her arama bütün talepleri okur. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_product_requests IN SHARE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Ürün talepleri kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE INDEX stock_product_requests_carried_request_idx ON stock_product_requests(account_id, carried_from_request_id) WHERE carried_from_request_id IS NOT NULL;
CREATE INDEX stock_product_requests_carried_transfer_idx ON stock_product_requests(account_id, carried_from_transfer_id) WHERE carried_from_transfer_id IS NOT NULL;
CREATE INDEX stock_product_requests_merged_into_idx ON stock_product_requests(account_id, merged_into_id) WHERE merged_into_id IS NOT NULL;
