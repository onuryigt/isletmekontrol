-- Sadakat kademeleri (isletme-159): işletmenin yazdığı ad, harcama sınırı ve oran.
-- Her değişiklik yeni satırdır: satış, yapıldığı anda geçerli kademelerle hesaplanır.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses, branches IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Sadakat kademeleri için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE "loyalty_tier_sets" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "valid_from" TIMESTAMP(3) NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "reset_months" INTEGER,
    "tiers" JSONB NOT NULL,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "loyalty_tier_sets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "loyalty_tier_sets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "loyalty_tier_sets_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "loyalty_tier_sets_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "loyalty_tier_sets_account_id_idx" ON "loyalty_tier_sets"("account_id");
CREATE INDEX "loyalty_tier_sets_business_id_branch_id_valid_from_idx" ON "loyalty_tier_sets"("business_id", "branch_id", "valid_from");
ALTER TABLE "loyalty_tier_sets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_tier_sets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_tier_sets"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
