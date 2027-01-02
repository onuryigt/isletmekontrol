-- Abonelikte saklanan ama şu an kullanılmayan kartlar (sağlayıcının kart anahtarı; kart numarası yok).
-- Kullanılan kart subscriptions satırında kalır. Eski sürüm okumaz ve yazmaz.
SET LOCAL lock_timeout = '5s';

CREATE TABLE "billing_cards" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "label" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_cards_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "billing_cards_account_id_provider_ref_key" ON "billing_cards"("account_id", "provider", "ref");

ALTER TABLE "billing_cards" ADD CONSTRAINT "billing_cards_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "billing_cards" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "billing_cards" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "billing_cards" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Makbuz, kart sonradan değişse de çekilen kartı yazsın. Boş kalabilir; eski sürüm okumaz ve yazmaz.
ALTER TABLE "payments" ADD COLUMN "method_label" TEXT;
