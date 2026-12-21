-- Sadakat denetimi: hesap dondurma, onaylı bakiye düzeltmesi, şüpheli hareket incelemesi,
-- e-posta doğrulama gönderim zamanı.

ALTER TABLE "loyalty_members" ADD COLUMN "frozen_at" TIMESTAMP(3);
ALTER TABLE "loyalty_members" ADD COLUMN "frozen_reason" TEXT;
ALTER TABLE "loyalty_members" ADD COLUMN "frozen_by_name" TEXT;

-- Mutlak değeri bu eşiğe ulaşan elle düzeltme ikinci bir yöneticinin onayını bekler. Boş: onaysız.
ALTER TABLE "loyalty_programs" ADD COLUMN "adjust_approval_limit" INTEGER;

ALTER TABLE "pos_member_wallets" ADD COLUMN "verify_sent_at" TIMESTAMP(3);

CREATE TABLE "loyalty_adjust_requests" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "points" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID,
    "requested_by_name" TEXT NOT NULL,
    "decided_by_id" UUID,
    "decided_by_name" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "transaction_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "loyalty_adjust_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "loyalty_adjust_requests_status_check" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    CONSTRAINT "loyalty_adjust_requests_member_fkey" FOREIGN KEY ("account_id", "member_id")
      REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "loyalty_adjust_requests_account_id_idx" ON "loyalty_adjust_requests"("account_id");
CREATE INDEX "loyalty_adjust_requests_business_status_idx" ON "loyalty_adjust_requests"("business_id", "status", "created_at");
CREATE INDEX "loyalty_adjust_requests_member_idx" ON "loyalty_adjust_requests"("member_id");

ALTER TABLE "loyalty_adjust_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_adjust_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_adjust_requests"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "loyalty_fraud_reviews" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "rule" TEXT NOT NULL,
    "window_key" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT,
    "reviewed_by_id" UUID,
    "reviewed_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "loyalty_fraud_reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "loyalty_fraud_reviews_status_check" CHECK ("status" IN ('CLEARED', 'SUSPICIOUS')),
    CONSTRAINT "loyalty_fraud_reviews_member_fkey" FOREIGN KEY ("account_id", "member_id")
      REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "loyalty_fraud_reviews_flag_key" ON "loyalty_fraud_reviews"("account_id", "member_id", "rule", "window_key");
CREATE INDEX "loyalty_fraud_reviews_business_idx" ON "loyalty_fraud_reviews"("business_id", "created_at");

ALTER TABLE "loyalty_fraud_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_fraud_reviews" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_fraud_reviews"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
