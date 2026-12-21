-- u-muhasebe: muhasebe denetim eşikleri, KDV beyanname kilidi, vade hatırlatması,
-- fatura itirazının tedarikçiye gönderimi ve KDV oranı değişikliğinin geçerlilik tarihi.

-- İşletme başına denetim eşikleri (fatura fiyat sapması, birim maliyet sıçraması,
-- KDV beyanname dönemi, vade hatırlatması).
CREATE TABLE "finance_control_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "price_deviation_pct" INTEGER NOT NULL DEFAULT 10,
    "cost_jump_pct" INTEGER NOT NULL DEFAULT 10,
    "vat_cadence" TEXT NOT NULL DEFAULT 'MONTHLY',
    "due_reminder_days" INTEGER NOT NULL DEFAULT 0,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "finance_control_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "finance_control_settings_price_check" CHECK ("price_deviation_pct" BETWEEN 1 AND 500),
    CONSTRAINT "finance_control_settings_cost_check" CHECK ("cost_jump_pct" BETWEEN 1 AND 500),
    CONSTRAINT "finance_control_settings_cadence_check" CHECK ("vat_cadence" IN ('MONTHLY', 'QUARTERLY')),
    CONSTRAINT "finance_control_settings_days_check" CHECK ("due_reminder_days" BETWEEN 0 AND 14)
);
CREATE UNIQUE INDEX "finance_control_settings_business_id_key" ON "finance_control_settings"("business_id");
CREATE INDEX "finance_control_settings_account_id_idx" ON "finance_control_settings"("account_id");
ALTER TABLE "finance_control_settings" ADD CONSTRAINT "finance_control_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "finance_control_settings" ADD CONSTRAINT "finance_control_settings_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- KDV beyanname dönemi kilidi: kilitli dönemin tarihine fatura yazılamaz, onaylanamaz, iptal edilemez.
CREATE TABLE "vat_declaration_locks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "cadence" TEXT NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "output_vat" INTEGER NOT NULL,
    "input_vat" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL DEFAULT '{}',
    "note" TEXT,
    "locked_by_id" UUID,
    "locked_by_name" TEXT NOT NULL,
    "locked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unlocked_at" TIMESTAMP(3),
    "unlocked_by_name" TEXT,
    "unlock_reason" TEXT,
    CONSTRAINT "vat_declaration_locks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vat_declaration_locks_cadence_check" CHECK ("cadence" IN ('MONTHLY', 'QUARTERLY')),
    CONSTRAINT "vat_declaration_locks_range_check" CHECK ("period_end" >= "period_start")
);
CREATE INDEX "vat_declaration_locks_account_id_idx" ON "vat_declaration_locks"("account_id");
CREATE INDEX "vat_declaration_locks_business_id_period_start_idx" ON "vat_declaration_locks"("business_id", "period_start");
-- Aynı dönem için tek etkin kilit.
CREATE UNIQUE INDEX "vat_declaration_locks_active_key" ON "vat_declaration_locks"("business_id", "period_start") WHERE "unlocked_at" IS NULL;
ALTER TABLE "vat_declaration_locks" ADD CONSTRAINT "vat_declaration_locks_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vat_declaration_locks" ADD CONSTRAINT "vat_declaration_locks_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Vadesi gelen taksit ve ödeme sözü hatırlatmasının tekil kaydı (ikinci kez gitmez).
CREATE TABLE "ledger_due_reminders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "ref_id" UUID NOT NULL,
    "due_date" DATE NOT NULL,
    "notified" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ledger_due_reminders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_due_reminders_kind_check" CHECK ("kind" IN ('INSTALLMENT', 'PROMISE'))
);
CREATE UNIQUE INDEX "ledger_due_reminders_ref_key" ON "ledger_due_reminders"("account_id", "kind", "ref_id", "due_date");
CREATE INDEX "ledger_due_reminders_account_id_idx" ON "ledger_due_reminders"("account_id");
ALTER TABLE "ledger_due_reminders" ADD CONSTRAINT "ledger_due_reminders_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "finance_control_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "finance_control_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "finance_control_settings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "vat_declaration_locks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vat_declaration_locks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "vat_declaration_locks"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ledger_due_reminders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_due_reminders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_due_reminders"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Fatura itirazı: tedarikçiye e-posta ve imzalı bağlantıdan cevap.
ALTER TABLE "ledger_invoice_disputes" ADD COLUMN "emailed_at" TIMESTAMP(3);
ALTER TABLE "ledger_invoice_disputes" ADD COLUMN "emailed_to" TEXT;
ALTER TABLE "ledger_invoice_disputes" ADD COLUMN "email_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ledger_invoice_disputes" ADD COLUMN "link_opened_at" TIMESTAMP(3);
ALTER TABLE "ledger_invoice_disputes" ADD COLUMN "party_reply" TEXT;
ALTER TABLE "ledger_invoice_disputes" ADD COLUMN "party_reply_note" TEXT;
ALTER TABLE "ledger_invoice_disputes" ADD COLUMN "party_reply_name" TEXT;
ALTER TABLE "ledger_invoice_disputes" ADD COLUMN "party_replied_at" TIMESTAMP(3);
ALTER TABLE "ledger_invoice_disputes" ADD CONSTRAINT "ledger_invoice_disputes_party_reply_check" CHECK ("party_reply" IS NULL OR "party_reply" IN ('ACCEPTED', 'REJECTED'));

-- KDV grubu: oran değişikliği ileri bir tarihte geçerli olabilir.
ALTER TABLE "pos_tax_groups" ADD COLUMN "pending_rate_bp" INTEGER;
ALTER TABLE "pos_tax_groups" ADD COLUMN "pending_from" DATE;
ALTER TABLE "pos_tax_groups" ADD CONSTRAINT "pos_tax_groups_pending_check" CHECK (("pending_rate_bp" IS NULL) = ("pending_from" IS NULL));

-- Zamanlayıcı: geçerlilik günü gelmiş oran değişikliği olan hesaplar.
CREATE FUNCTION pos_tax_change_due_accounts(day date) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT account_id FROM pos_tax_groups WHERE pending_from IS NOT NULL AND pending_from <= day
$$;
REVOKE ALL ON FUNCTION pos_tax_change_due_accounts(date) FROM PUBLIC;
