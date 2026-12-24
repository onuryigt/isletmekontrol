-- Sadakatte kazandıran ve ödül olabilen ürünler (isletme-157, isletme-160).
-- Her değişiklik yeni satırdır: adisyon, açıldığı anda geçerli seçimi kullanır.
-- Satır yoksa ya da alan boşsa bütün ürünler geçerlidir (bugünkü kural).
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Sadakat ürün seçimi için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE "loyalty_scopes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "valid_from" TIMESTAMP(3) NOT NULL,
    "earn" JSONB,
    "reward" JSONB,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "loyalty_scopes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "loyalty_scopes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "loyalty_scopes_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "loyalty_scopes_account_id_idx" ON "loyalty_scopes"("account_id");
CREATE INDEX "loyalty_scopes_business_id_valid_from_idx" ON "loyalty_scopes"("business_id", "valid_from");
ALTER TABLE "loyalty_scopes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_scopes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_scopes"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
