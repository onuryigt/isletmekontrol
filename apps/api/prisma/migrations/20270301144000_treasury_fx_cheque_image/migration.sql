-- s-finans: döviz banka hesabı (elle kur), ekstre satırından gider açma ve çek/senet görüntüsü eki.
-- Yeni tablo yok; var olan tabloların RLS politikaları geçerli.

ALTER TABLE "bank_accounts" ADD COLUMN "fx_rate" DECIMAL(18,6);
ALTER TABLE "bank_accounts" ADD COLUMN "fx_rate_date" DATE;
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_fx_rate_positive" CHECK ("fx_rate" IS NULL OR "fx_rate" > 0);
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_currency_known" CHECK ("currency" IN ('TRY', 'USD', 'EUR', 'GBP', 'CHF'));

ALTER TABLE "bank_statement_lines" ADD COLUMN "fx_rate" DECIMAL(18,6);
-- Ekstre satırından açılan gider: eşleme geri alınınca gider de silinir (iz kalır).
ALTER TABLE "bank_statement_lines" ADD COLUMN "expense_created" BOOLEAN NOT NULL DEFAULT false;

ALTER TYPE "FinanceDocumentOwner" ADD VALUE IF NOT EXISTS 'CHEQUE';
