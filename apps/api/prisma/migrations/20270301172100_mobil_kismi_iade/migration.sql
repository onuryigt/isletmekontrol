-- k4-sadakat 6: mobil ödemede kısmi iade.
-- Biriken iade ödemenin üstünde tutulur; veritabanı kısıtı toplamın ödenen tutarı aşmasını engeller.
ALTER TABLE "mobile_payments"
  ADD COLUMN "refunded_amount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "refund_lock_at" TIMESTAMP(3),
  ADD CONSTRAINT "mobile_payments_refunded_check" CHECK ("refunded_amount" >= 0 AND "refunded_amount" <= "amount");

CREATE TABLE "mobile_payment_refunds" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "lines" JSONB,
    "reason" TEXT NOT NULL,
    "by_name" TEXT NOT NULL,
    "by_membership_id" UUID,
    "ticket_action" TEXT NOT NULL,
    "ticket_ref" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_payment_refunds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_payment_refunds_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "mobile_payment_refunds_action_check" CHECK ("ticket_action" IN ('NONE', 'REPOST', 'TICKET_REFUND')),
    CONSTRAINT "mobile_payment_refunds_payment_fkey" FOREIGN KEY ("payment_id") REFERENCES "mobile_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_payment_refunds_account_id_idx" ON "mobile_payment_refunds"("account_id");
CREATE INDEX "mobile_payment_refunds_payment_created_idx" ON "mobile_payment_refunds"("payment_id", "created_at");
ALTER TABLE "mobile_payment_refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_payment_refunds" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_payment_refunds"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
