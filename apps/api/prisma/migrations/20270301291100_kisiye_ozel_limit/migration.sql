-- Kişiye özel indirim, ikram ve iptal limiti: yeni tablo; boş alan rolün limitini kullanır. Eski sürüm okumaz ve yazmaz.
SET LOCAL lock_timeout = '5s';

CREATE TABLE "pos_member_limits" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "max_discount_percent" INTEGER,
    "max_discount_amount" INTEGER,
    "max_treat_daily" INTEGER,
    "max_void_count_daily" INTEGER,
    "max_void_amount_daily" INTEGER,
    "max_price_drop_percent" INTEGER,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_member_limits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pos_member_limits_account_id_idx" ON "pos_member_limits"("account_id");

CREATE UNIQUE INDEX "pos_member_limits_business_id_membership_id_key" ON "pos_member_limits"("business_id", "membership_id");

ALTER TABLE "pos_member_limits" ADD CONSTRAINT "pos_member_limits_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_member_limits" ADD CONSTRAINT "pos_member_limits_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_member_limits" ADD CONSTRAINT "pos_member_limits_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "pos_member_limits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_member_limits" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_member_limits" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
