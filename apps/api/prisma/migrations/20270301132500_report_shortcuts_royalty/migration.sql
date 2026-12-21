-- Rapor kısayolları ve şube royalty oranları (Kardo üstünlük turu, rapor3 ekibi).
--
-- report_shortcuts: kişinin kendi rapor kısayolları. Kişi yalnız kendi
-- satırlarını görür ve değiştirir (uygulama katmanında üyelikle süzülür; hesap
-- ayrımı RLS ile). Yol yalnız panel içi adres olabilir.
CREATE TABLE "report_shortcuts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "path" VARCHAR(500) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_shortcuts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "report_shortcuts_path_check" CHECK ("path" ~ '^/panel/[^\s]*$'),
    CONSTRAINT "report_shortcuts_title_check" CHECK (length(btrim("title")) > 0)
);

CREATE UNIQUE INDEX "report_shortcuts_membership_id_path_key" ON "report_shortcuts"("membership_id", "path");
CREATE INDEX "report_shortcuts_account_id_membership_id_idx" ON "report_shortcuts"("account_id", "membership_id");

ALTER TABLE "report_shortcuts" ADD CONSTRAINT "report_shortcuts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "report_shortcuts" ADD CONSTRAINT "report_shortcuts_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "report_shortcuts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "report_shortcuts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "report_shortcuts" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- branch_royalty_rates: şube cirosundan genel merkeze düşen pay (onbinde bir;
-- 500 = %5). Satır yoksa oran tanımlı değildir.
CREATE TABLE "branch_royalty_rates" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "rate_bp" INTEGER NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_royalty_rates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_royalty_rates_rate_check" CHECK ("rate_bp" >= 0 AND "rate_bp" <= 5000)
);

CREATE UNIQUE INDEX "branch_royalty_rates_branch_id_key" ON "branch_royalty_rates"("branch_id");
CREATE INDEX "branch_royalty_rates_account_id_idx" ON "branch_royalty_rates"("account_id");

ALTER TABLE "branch_royalty_rates" ADD CONSTRAINT "branch_royalty_rates_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_royalty_rates" ADD CONSTRAINT "branch_royalty_rates_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "branch_royalty_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_royalty_rates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_royalty_rates" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
