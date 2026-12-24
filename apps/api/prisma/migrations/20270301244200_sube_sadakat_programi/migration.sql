-- Şubenin kendi sadakat programı (isletme-162) ve üyenin o programdaki bakiyesi.
-- Üye kartı işletmede tek kalır; ortak programın bakiyesi üye kartında durur.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses, branches, loyalty_members IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Şube sadakat programı için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE "loyalty_branch_programs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL,
    "name" TEXT NOT NULL,
    "stamp_threshold" INTEGER NOT NULL,
    "stamp_reward" TEXT NOT NULL,
    "earn_rate_bp" INTEGER NOT NULL,
    "min_spend" INTEGER NOT NULL,
    "discount_rate_bp" INTEGER NOT NULL,
    "discount_cap" INTEGER,
    "discount_frequency" TEXT NOT NULL,
    "expiry_days" INTEGER,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "loyalty_branch_programs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "loyalty_branch_programs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "loyalty_branch_programs_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "loyalty_branch_programs_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "loyalty_branch_programs_account_id_idx" ON "loyalty_branch_programs"("account_id");
CREATE INDEX "loyalty_branch_programs_business_id_idx" ON "loyalty_branch_programs"("business_id");
-- Şubede aynı anda tek program sürer.
CREATE UNIQUE INDEX "loyalty_branch_programs_live_key" ON "loyalty_branch_programs"("branch_id") WHERE "ended_at" IS NULL;
ALTER TABLE "loyalty_branch_programs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_branch_programs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_branch_programs"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "loyalty_branch_wallets" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "earned_total" INTEGER NOT NULL DEFAULT 0,
    "redeemed_total" INTEGER NOT NULL DEFAULT 0,
    "last_activity_at" TIMESTAMP(3),
    CONSTRAINT "loyalty_branch_wallets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "loyalty_branch_wallets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "loyalty_branch_wallets_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "loyalty_branch_wallets_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "loyalty_branch_wallets_member_id_branch_id_key" ON "loyalty_branch_wallets"("member_id", "branch_id");
CREATE INDEX "loyalty_branch_wallets_account_id_idx" ON "loyalty_branch_wallets"("account_id");
CREATE INDEX "loyalty_branch_wallets_branch_id_idx" ON "loyalty_branch_wallets"("branch_id");
ALTER TABLE "loyalty_branch_wallets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_branch_wallets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_branch_wallets"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
