-- Faturada KDV tevkifatı ve istisna kodu: kalemde kod, oran ve tutar; belgede toplam. Gelen e-Faturada da kod ve oran.
-- Yalnız ekler; eski kayıtlarda tevkifat sıfırdır ve toplamlar değişmez.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ledger_invoices, ledger_invoice_lines, incoming_einvoice_lines IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Fatura tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE ledger_invoices
  ADD COLUMN withheld_vat integer NOT NULL DEFAULT 0;

ALTER TABLE ledger_invoice_lines
  ADD COLUMN withholding_code text,
  ADD COLUMN withholding_rate integer,
  ADD COLUMN withheld integer NOT NULL DEFAULT 0,
  ADD COLUMN exemption_code text;

ALTER TABLE incoming_einvoice_lines
  ADD COLUMN withholding_code text,
  ADD COLUMN withholding_rate integer,
  ADD COLUMN exemption_code text;

-- Eski satırlar taranmaz; yeni yazılan her satır denetlenir.
ALTER TABLE ledger_invoice_lines
  ADD CONSTRAINT ledger_invoice_lines_withholding_check
  CHECK ((withholding_code IS NULL) = (withholding_rate IS NULL) AND (withholding_rate IS NULL OR withholding_rate BETWEEN 1 AND 10) AND (withholding_code IS NOT NULL OR withheld = 0)) NOT VALID;
