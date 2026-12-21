-- k5-finans B13: vade hatırlatması gönderiminde deneme sayısı ve son deneme anı.
-- Takılan PENDING (süreç düştü) ve FAILED satırlar sınırlı sayıda yeniden denenir;
-- satır koşullu UPDATE ile "talep edilir" (çift gönderim olmaz). Var olan satırlarda
-- ilk deneme oluşturulma anıdır.
ALTER TABLE "ledger_due_reminder_sends" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ledger_due_reminder_sends" ADD COLUMN "last_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "ledger_due_reminder_sends" SET "last_attempt_at" = "created_at";
ALTER TABLE "ledger_due_reminder_sends" ADD CONSTRAINT "ledger_due_reminder_sends_attempts_check" CHECK ("attempts" >= 1);
CREATE INDEX "ledger_due_reminder_sends_retry_idx" ON "ledger_due_reminder_sends"("status", "last_attempt_at") WHERE "status" IN ('PENDING', 'FAILED');

-- k5-finans A13: havale ile yapılan personel ödemesinde paranın çıktığı banka hesabı
-- (isteğe bağlı). Hareket ayrıca yazılmaz: banka ekstresindeki çıkış satırı bu
-- ödemeye eşlenir (bank_statement_lines.staff_entry_id), böylece çift kayıt olmaz.
ALTER TABLE "staff_ledger_entries" ADD COLUMN "bank_account_id" UUID;
CREATE INDEX "staff_ledger_entries_bank_account_id_idx" ON "staff_ledger_entries"("bank_account_id");

ALTER TABLE "bank_statement_lines" ADD COLUMN "staff_entry_id" UUID;
CREATE INDEX "bank_statement_lines_staff_entry_id_idx" ON "bank_statement_lines"("staff_entry_id");
-- Bir personel ödemesi en çok bir eşlenmiş ekstre satırına bağlanır.
CREATE UNIQUE INDEX "bank_statement_lines_staff_entry_matched_key" ON "bank_statement_lines"("staff_entry_id") WHERE "staff_entry_id" IS NOT NULL;
