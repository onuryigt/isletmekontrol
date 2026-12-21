-- Kardo üstünlük turu (adisyon2): tutar hatalı adisyonda "incelendi / uzlaştırıldı" işareti.
-- Adisyon başına tek işaret; işaret anındaki toplam ve ödenen saklanır. Sonradan
-- tutar değişirse işaret geçersiz sayılır ve adisyon yeniden listede görünür.

CREATE TABLE "pos_ticket_reviews" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT,
    "total_at" INTEGER NOT NULL,
    "paid_at" INTEGER NOT NULL,
    "reviewed_by_id" UUID,
    "reviewed_by_name" TEXT NOT NULL,
    "reviewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pos_ticket_reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pos_ticket_reviews_status_check" CHECK ("status" IN ('REVIEWED', 'RECONCILED'))
);

CREATE UNIQUE INDEX "pos_ticket_reviews_account_id_id_key" ON "pos_ticket_reviews"("account_id", "id");
CREATE UNIQUE INDEX "pos_ticket_reviews_account_id_ticket_id_key" ON "pos_ticket_reviews"("account_id", "ticket_id");
CREATE INDEX "pos_ticket_reviews_account_id_idx" ON "pos_ticket_reviews"("account_id");

ALTER TABLE "pos_ticket_reviews" ADD CONSTRAINT "pos_ticket_reviews_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_ticket_reviews" ADD CONSTRAINT "pos_ticket_reviews_account_id_ticket_id_fkey" FOREIGN KEY ("account_id", "ticket_id") REFERENCES "pos_tickets"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_ticket_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_ticket_reviews" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_ticket_reviews"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
