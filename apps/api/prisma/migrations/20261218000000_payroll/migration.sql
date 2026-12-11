-- 8. aşama: personel ücreti (personel maliyeti / ciro oranı için).
-- CreateEnum
CREATE TYPE "PayType" AS ENUM ('HOURLY', 'MONTHLY');

-- CreateTable
CREATE TABLE "member_pay_rates" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "pay_type" "PayType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "monthly_hours" INTEGER NOT NULL DEFAULT 225,
    "effective_from" DATE NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_pay_rates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "member_pay_rates_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "member_pay_rates_monthly_hours_check" CHECK ("monthly_hours" BETWEEN 1 AND 744)
);

-- CreateIndex
CREATE UNIQUE INDEX "member_pay_rates_account_id_membership_id_effective_from_key" ON "member_pay_rates"("account_id", "membership_id", "effective_from");

-- CreateIndex
CREATE INDEX "member_pay_rates_account_id_idx" ON "member_pay_rates"("account_id");

-- AddForeignKey
ALTER TABLE "member_pay_rates" ADD CONSTRAINT "member_pay_rates_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_pay_rates" ADD CONSTRAINT "member_pay_rates_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "member_pay_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_pay_rates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "member_pay_rates" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Yeni izinler yalnızca sahip rolüne: ücret hassas veridir, diğer rollere
-- hesap sahibi isterse Roller ekranından verir.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, 'ACCOUNT'::"PermissionScope"
FROM "roles" r
CROSS JOIN (VALUES ('PAYROLL_VIEW'), ('PAYROLL_MANAGE')) AS p(permission)
WHERE r."is_owner"
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
