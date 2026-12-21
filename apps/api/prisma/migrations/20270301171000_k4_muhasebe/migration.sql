-- k4-muhasebe (kapatma turu): vade hatırlatmasının borçluya e-posta/SMS ile
-- gitmesi ve stok tüketim raporunda sapma eşiği.

-- B13: kanal anahtarları (varsayılan kapalı) ve cari bazında "hatırlatma gönderme".
ALTER TABLE "finance_control_settings" ADD COLUMN "due_reminder_email" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "finance_control_settings" ADD COLUMN "due_reminder_sms" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ledger_parties" ADD COLUMN "no_due_reminder" BOOLEAN NOT NULL DEFAULT false;

-- B13: borçluya giden her hatırlatmanın kaydı (kime, hangi kanal, sonuç).
-- Aynı vade ve kanal için tek satır: ikinci kez gönderilmez.
CREATE TABLE "ledger_due_reminder_sends" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "ref_id" UUID NOT NULL,
    "due_date" DATE NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMP(3),
    CONSTRAINT "ledger_due_reminder_sends_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_due_reminder_sends_kind_check" CHECK ("kind" IN ('INSTALLMENT', 'PROMISE')),
    CONSTRAINT "ledger_due_reminder_sends_channel_check" CHECK ("channel" IN ('EMAIL', 'SMS')),
    CONSTRAINT "ledger_due_reminder_sends_status_check" CHECK ("status" IN ('PENDING', 'SENT', 'FAILED'))
);
CREATE UNIQUE INDEX "ledger_due_reminder_sends_ref_key" ON "ledger_due_reminder_sends"("account_id", "kind", "ref_id", "due_date", "channel");
CREATE INDEX "ledger_due_reminder_sends_account_id_idx" ON "ledger_due_reminder_sends"("account_id");
CREATE INDEX "ledger_due_reminder_sends_business_id_created_at_idx" ON "ledger_due_reminder_sends"("business_id", "created_at");
ALTER TABLE "ledger_due_reminder_sends" ADD CONSTRAINT "ledger_due_reminder_sends_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_due_reminder_sends" ADD CONSTRAINT "ledger_due_reminder_sends_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ledger_due_reminder_sends" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_due_reminder_sends" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_due_reminder_sends"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- 49–50: tüketim raporunda ürün sapması (sayım farkı / reçeteden, %) bu eşiği
-- aşınca "Sayım iste" ve "Reçeteyi düzelt" gösterilir. Boş: kapalı.
ALTER TABLE "stock_settings" ADD COLUMN "usage_deviation_alert" INTEGER DEFAULT 10;
ALTER TABLE "stock_settings" ADD CONSTRAINT "stock_settings_usage_deviation_alert_check" CHECK ("usage_deviation_alert" IS NULL OR "usage_deviation_alert" BETWEEN 1 AND 500);
