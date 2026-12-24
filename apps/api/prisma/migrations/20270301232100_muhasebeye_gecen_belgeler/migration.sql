-- Muhasebe dosyasına giren belgenin işareti: ne zaman, kim aldı ve o anki içeriğin özeti. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, ledger_invoices IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Muhasebe işareti için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE ledger_invoice_exports (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  -- Aynı dosyaya giren belgeler aynı kimliği taşır.
  batch_id uuid NOT NULL,
  layout text NOT NULL,
  -- Muhasebe fişini oluşturan alanların özeti.
  fingerprint text NOT NULL,
  -- Belgenin aktarıldığı andaki onay zamanı: farklıysa belge sonradan değişmiştir.
  approved_at timestamp(3),
  exported_at timestamp(3) NOT NULL,
  exported_by_id uuid,
  exported_by_name text NOT NULL,
  CONSTRAINT ledger_invoice_exports_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT ledger_invoice_exports_invoice_fkey FOREIGN KEY (account_id, invoice_id) REFERENCES ledger_invoices(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX ledger_invoice_exports_account_id_id_key ON ledger_invoice_exports(account_id, id);
CREATE INDEX ledger_invoice_exports_account_id_idx ON ledger_invoice_exports(account_id);
CREATE UNIQUE INDEX ledger_invoice_exports_account_id_invoice_id_key ON ledger_invoice_exports(account_id, invoice_id);
CREATE UNIQUE INDEX ledger_invoice_exports_invoice_id_key ON ledger_invoice_exports(invoice_id);
CREATE INDEX ledger_invoice_exports_business_id_exported_at_idx ON ledger_invoice_exports(business_id, exported_at);
CREATE INDEX ledger_invoice_exports_batch_id_idx ON ledger_invoice_exports(batch_id);
ALTER TABLE ledger_invoice_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_invoice_exports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ledger_invoice_exports
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
