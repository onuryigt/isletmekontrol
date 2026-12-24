-- Ürün talebi: sonraki sevkiyata bırakılan miktarın kaynağı, arşiv ve kaydedildiği andaki kural uyarıları. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_transfers IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE stock_product_requests IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Ürün talepleri kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE stock_product_requests
  ADD COLUMN carried_from_request_id uuid,
  ADD COLUMN carried_from_transfer_id uuid,
  ADD COLUMN archived_at timestamp(3),
  ADD COLUMN archived_by_name text,
  ADD COLUMN rule_warnings jsonb,
  ADD CONSTRAINT stock_product_requests_carried_check CHECK (carried_from_request_id IS NULL OR carried_from_transfer_id IS NULL),
  ADD CONSTRAINT stock_product_requests_carried_request_fkey FOREIGN KEY (account_id, carried_from_request_id) REFERENCES stock_product_requests(account_id, id) ON DELETE SET NULL (carried_from_request_id) ON UPDATE CASCADE,
  ADD CONSTRAINT stock_product_requests_carried_transfer_fkey FOREIGN KEY (account_id, carried_from_transfer_id) REFERENCES stock_transfers(account_id, id) ON DELETE SET NULL (carried_from_transfer_id) ON UPDATE CASCADE;
-- Bir onaydan ya da teslimden aynı anda tek taslak açık kalır.
CREATE UNIQUE INDEX stock_product_requests_carried_request_key ON stock_product_requests(carried_from_request_id) WHERE status <> 'CANCELLED';
CREATE UNIQUE INDEX stock_product_requests_carried_transfer_key ON stock_product_requests(carried_from_transfer_id) WHERE status <> 'CANCELLED';
