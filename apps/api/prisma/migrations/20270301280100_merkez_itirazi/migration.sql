-- isletme-117 ve isletme-118: kalem seçerek fatura itirazı, yazışma ve kanıt dosyası; kabulde fark faturası;
-- şubenin ekstreye kendi bakiyesi ve hatalı satırlarla itirazı (docs/sozlesme/merkez-faturasina-itiraz.md).
CREATE TABLE ledger_dispute_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  dispute_id uuid NOT NULL REFERENCES ledger_invoice_disputes(id) ON DELETE CASCADE,
  -- RAISER: itiraz eden şube. ISSUER: faturayı kesen taraf.
  side text NOT NULL CHECK (side IN ('RAISER','ISSUER')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_by_id uuid,
  created_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ledger_dispute_messages_dispute_id_idx ON ledger_dispute_messages(dispute_id, created_at);
ALTER TABLE ledger_dispute_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_dispute_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ledger_dispute_messages
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Fatura itirazının kanıtı ya da ekstre itirazının dosyası.
CREATE TABLE finance_case_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  owner_type text NOT NULL CHECK (owner_type IN ('DISPUTE','STATEMENT')),
  owner_id uuid NOT NULL,
  storage_key text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  uploaded_by_id uuid,
  uploaded_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX finance_case_files_owner_idx ON finance_case_files(owner_type, owner_id);
CREATE INDEX finance_case_files_account_id_idx ON finance_case_files(account_id);
ALTER TABLE finance_case_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_case_files FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finance_case_files
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ledger_invoices, ledger_invoice_lines, ledger_invoice_disputes, franchise_statement_acks IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Fatura tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE ledger_invoice_disputes
  ADD COLUMN reason_code text,
  ADD COLUMN lines jsonb NOT NULL DEFAULT '[]',
  -- Karşı taraf kendi şubemizse onun belgesi ve şubesi: itirazı o taraf sonuçlandırır.
  ADD COLUMN counter_invoice_id uuid,
  ADD COLUMN counter_branch_id uuid,
  ADD COLUMN counter_business_id uuid,
  ADD COLUMN settlement text,
  ADD COLUMN accepted_amount integer,
  ADD COLUMN settlement_invoice_id uuid,
  ADD COLUMN counter_settlement_invoice_id uuid,
  ADD CONSTRAINT ledger_invoice_disputes_settlement_check CHECK (settlement IN ('RETURN','PRICE_DIFFERENCE','NONE')) NOT VALID;
CREATE INDEX ledger_invoice_disputes_counter_invoice_idx ON ledger_invoice_disputes(counter_invoice_id) WHERE counter_invoice_id IS NOT NULL;

-- DIFFERENCE: itiraz kabulünde kesilen fark faturası. Mal geri gitmez, yalnız tutar düşer; bu yüzden kalemi
-- return_of_line_id ile değil ayrı sütunla bağlanır.
ALTER TABLE ledger_invoice_lines ADD COLUMN difference_of_line_id uuid;
ALTER TABLE ledger_invoices
  DROP CONSTRAINT ledger_invoices_return_source_check,
  ADD CONSTRAINT ledger_invoices_return_source_check CHECK ((return_of_id IS NULL OR is_return) AND return_source IN ('ORIGINAL','LINKED','DIFFERENCE')) NOT VALID;

ALTER TABLE franchise_statement_acks
  ADD COLUMN reported_balance integer,
  ADD COLUMN entry_ids jsonb NOT NULL DEFAULT '[]';
