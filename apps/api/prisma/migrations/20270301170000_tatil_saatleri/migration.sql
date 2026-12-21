-- u-merkez F4: resmi tatillerin şube saatlerine kendiliğinden uygulanması.

-- Şubenin tatil kuralı: resmi tatillerde (işletmenin tatil listesi) kendiliğinden kapalı mı?
CREATE TABLE "branch_holiday_policies" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "closed_on_holidays" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_holiday_policies_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "branch_holiday_policies_branch_id_key" ON "branch_holiday_policies"("branch_id");
CREATE INDEX "branch_holiday_policies_account_id_idx" ON "branch_holiday_policies"("account_id");
ALTER TABLE "branch_holiday_policies" ADD CONSTRAINT "branch_holiday_policies_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_holiday_policies" ADD CONSTRAINT "branch_holiday_policies_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_holiday_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_holiday_policies" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_holiday_policies" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Şubenin tek gün istisnası: "bu tatilde açığız" (isteğe bağlı özel saatle) ya da "bu gün kapalıyız".
CREATE TABLE "branch_special_days" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "open" BOOLEAN NOT NULL,
    "open_minute" INTEGER,
    "close_minute" INTEGER,
    "note" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_special_days_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_special_days_minutes_check" CHECK (
      ("open_minute" IS NULL AND "close_minute" IS NULL) OR
      ("open" AND "open_minute" BETWEEN 0 AND 1439 AND "close_minute" BETWEEN 0 AND 1439 AND "open_minute" <> "close_minute")
    ),
    CONSTRAINT "branch_special_days_note_check" CHECK ("note" IS NULL OR length("note") <= 200)
);
CREATE UNIQUE INDEX "branch_special_days_branch_id_date_key" ON "branch_special_days"("branch_id", "date");
CREATE INDEX "branch_special_days_account_id_idx" ON "branch_special_days"("account_id");
ALTER TABLE "branch_special_days" ADD CONSTRAINT "branch_special_days_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_special_days" ADD CONSTRAINT "branch_special_days_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_special_days" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_special_days" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_special_days" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
