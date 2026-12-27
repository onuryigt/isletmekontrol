-- isletme-102 ve isletme-106: iade faturası, iade edilen asıl faturaya ve
-- kalemlerine bağlanır. Eski satırlar değişmez; boş bağ "bağlantısız iade" demektir.
-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ledger_invoices, ledger_invoice_lines, stock_request_keys IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Fatura tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- return_source ORIGINAL: asıl faturadan açıldı. LINKED: elle girilmişti, sonradan bağlandı.
-- Yeni sütunlar boş olduğundan kurallar var olan satırlarda zaten sağlanır; tablo taranmaz.
ALTER TABLE ledger_invoices
  ADD COLUMN return_of_id uuid,
  ADD COLUMN return_source text,
  ADD CONSTRAINT ledger_invoices_return_source_check CHECK ((return_of_id IS NULL OR is_return) AND return_source IN ('ORIGINAL','LINKED')) NOT VALID,
  ADD CONSTRAINT ledger_invoices_return_of_id_fkey FOREIGN KEY (account_id,return_of_id) REFERENCES ledger_invoices(account_id,id) ON DELETE SET NULL (return_of_id) NOT VALID;
CREATE INDEX ledger_invoices_return_of_id_idx ON ledger_invoices(return_of_id) WHERE return_of_id IS NOT NULL;
ALTER TABLE ledger_invoice_lines ADD COLUMN return_of_line_id uuid;

-- Yanıtı kaybolan iade isteği yinelenince ikinci iade açılmaz. Kural yalnız genişler.
ALTER TABLE stock_request_keys
  DROP CONSTRAINT stock_request_keys_kind_check,
  ADD CONSTRAINT stock_request_keys_kind_check CHECK (kind IN ('ENTRY','WASTE','TRANSFER','INVOICE_RETURN')) NOT VALID;
