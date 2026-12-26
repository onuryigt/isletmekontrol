-- Teslimde geri çevrilen (bozuk, yanlış, tarihi geçmiş) miktar ve nedeni. Stoğa girmez, teslim miktarına sayılmaz.
-- Kilit kısa beklenir, denetim var olan satırları okumaz (NOT VALID).
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE purchase_receipt_lines IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Teslim kayıtları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE purchase_receipt_lines ADD COLUMN rejected_quantity numeric(18,4) NOT NULL DEFAULT 0;
ALTER TABLE purchase_receipt_lines ADD COLUMN reject_reason varchar(20);
-- Geri çevrilen malın faturayla stoğa girmiş olup teslimde stoktan düşülen kısmı (sipariş birimiyle).
ALTER TABLE purchase_receipt_lines ADD COLUMN rejected_stocked numeric(18,6) NOT NULL DEFAULT 0;
ALTER TABLE purchase_receipt_lines ADD CONSTRAINT purchase_receipt_lines_reject_check
  CHECK (rejected_quantity >= 0 AND (rejected_quantity > 0) = (reject_reason IS NOT NULL)) NOT VALID;
-- Kabul edilen miktar, malın tamamı geri çevrildiyse sıfır olabilir.
ALTER TABLE purchase_receipt_lines DROP CONSTRAINT "purchase_receipt_lines_quantity_check";
ALTER TABLE purchase_receipt_lines ADD CONSTRAINT purchase_receipt_lines_quantity_check
  CHECK (quantity > 0 OR (quantity = 0 AND rejected_quantity > 0)) NOT VALID;
