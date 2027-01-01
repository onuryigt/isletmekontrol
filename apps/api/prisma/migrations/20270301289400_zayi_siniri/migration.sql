-- Şubenin zayi sınırı: zayi maliyeti cironun en çok binde kaçı olsun.
-- Eski sürüm okumaz ve yazmaz.
CREATE TABLE "branch_waste_limits" (
    "branch_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "limit_permille" INTEGER NOT NULL,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_waste_limits_pkey" PRIMARY KEY ("branch_id"),
    CONSTRAINT "branch_waste_limits_limit_permille_check" CHECK ("limit_permille" BETWEEN 1 AND 500)
);

CREATE UNIQUE INDEX "branch_waste_limits_account_id_branch_id_key" ON "branch_waste_limits"("account_id", "branch_id");

ALTER TABLE "branch_waste_limits" ADD CONSTRAINT "branch_waste_limits_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_waste_limits" ADD CONSTRAINT "branch_waste_limits_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "branch_waste_limits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_waste_limits" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_waste_limits" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
