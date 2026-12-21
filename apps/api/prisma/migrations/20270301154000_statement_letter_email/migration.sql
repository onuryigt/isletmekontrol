-- Kapanış turu (k-fatura): mutabakat mektubunu e-postayla gönderme ve
-- karşı tarafın imzalı bağlantıdan cevap vermesi.
ALTER TABLE "ledger_statement_letters" ADD COLUMN "emailed_at" TIMESTAMP(3);
ALTER TABLE "ledger_statement_letters" ADD COLUMN "emailed_to" TEXT;
ALTER TABLE "ledger_statement_letters" ADD COLUMN "email_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ledger_statement_letters" ADD COLUMN "link_opened_at" TIMESTAMP(3);
ALTER TABLE "ledger_statement_letters" ADD COLUMN "answered_via" TEXT;
ALTER TABLE "ledger_statement_letters" ADD CONSTRAINT "ledger_statement_letters_answered_via_check" CHECK ("answered_via" IS NULL OR "answered_via" IN ('PANEL', 'LINK'));
