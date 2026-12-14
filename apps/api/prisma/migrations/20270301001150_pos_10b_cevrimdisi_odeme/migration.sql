-- POS-10b: çevrimdışı nakit ödeme, "sonra eşle" kart ödemesi, kasa farkı kaydı,
-- terminal kuyruk durumu (docs/pos-cevrimdisi.md §8, §14–§18).

-- Ödemenin istemci anahtarı (PAY komutunun clientOpId'si), çevrimdışı işareti ve cihaz saati;
-- kart "sonra eşle" durumu (UNMATCHED → MATCHED / NOT_FOUND) ve eşleyen.
ALTER TABLE "pos_ticket_payments" ADD COLUMN     "client_op_id" UUID,
ADD COLUMN     "offline" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "client_at" TIMESTAMP(3),
ADD COLUMN     "match_status" TEXT,
ADD COLUMN     "matched_at" TIMESTAMP(3),
ADD COLUMN     "matched_by_name" TEXT,
ADD COLUMN     "match_note" TEXT;

-- Aynı istemci anahtarıyla ikinci ödeme satırı yazılamaz (olay tablosundaki tekilliğin yedeği).
CREATE UNIQUE INDEX "pos_ticket_payments_account_id_client_op_id_key" ON "pos_ticket_payments"("account_id", "client_op_id");
CREATE INDEX "pos_ticket_payments_account_id_offline_idx" ON "pos_ticket_payments"("account_id", "offline");
CREATE INDEX "pos_ticket_payments_match_status_idx" ON "pos_ticket_payments"("match_status");

-- Terminalin bildirdiği kuyruk durumu (gün sonunda "cihazda gönderilmemiş ödeme var" uyarısı).
ALTER TABLE "pos_terminals" ADD COLUMN     "queue_pending" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "queue_payments" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "queue_payment_total" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "queue_oldest_at" TIMESTAMP(3),
ADD COLUMN     "queue_reported_at" TIMESTAMP(3);

-- Çevrimdışı alınıp adisyona işlenemeyen nakit: kasa farkı (müşteriye iade ya da kasada fazla).
CREATE TABLE "pos_cash_diffs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "terminal_id" UUID,
    "ticket_id" UUID,
    "ticket_number" INTEGER,
    "client_op_id" UUID NOT NULL,
    "payment_method_id" UUID,
    "amount" INTEGER NOT NULL,
    "resolution" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "membership_id" UUID,
    "staff_name" TEXT NOT NULL,
    "client_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_cash_diffs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_cash_diffs_account_id_client_op_id_key" ON "pos_cash_diffs"("account_id", "client_op_id");
CREATE INDEX "pos_cash_diffs_account_id_idx" ON "pos_cash_diffs"("account_id");
CREATE INDEX "pos_cash_diffs_branch_id_created_at_idx" ON "pos_cash_diffs"("branch_id", "created_at");

ALTER TABLE "pos_cash_diffs" ADD CONSTRAINT "pos_cash_diffs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_cash_diffs" ADD CONSTRAINT "pos_cash_diffs_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "pos_cash_diffs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_cash_diffs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_cash_diffs" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
