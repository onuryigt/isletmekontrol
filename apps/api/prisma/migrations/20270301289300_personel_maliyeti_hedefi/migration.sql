-- Şubenin personel maliyeti hedefi: planlanan maliyet beklenen cironun en çok yüzde kaçı olsun.
-- Eski sürüm okumaz ve yazmaz.
CREATE TABLE "branch_labor_targets" (
    "branch_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "target_pct" INTEGER NOT NULL,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_labor_targets_pkey" PRIMARY KEY ("branch_id"),
    CONSTRAINT "branch_labor_targets_target_pct_check" CHECK ("target_pct" BETWEEN 1 AND 99)
);

CREATE UNIQUE INDEX "branch_labor_targets_account_id_branch_id_key" ON "branch_labor_targets"("account_id", "branch_id");

ALTER TABLE "branch_labor_targets" ADD CONSTRAINT "branch_labor_targets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_labor_targets" ADD CONSTRAINT "branch_labor_targets_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "branch_labor_targets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_labor_targets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_labor_targets" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
