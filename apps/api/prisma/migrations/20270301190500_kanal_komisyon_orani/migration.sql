-- isletme-48: girilmemiş komisyon oranı yüzde 0 sayılmaz; oran başlangıç
-- tarihiyle saklanır, her sipariş kendi gününün oranını taşır.

-- Boş oran: "girilmedi". Gerçek yüzde 0 yine 0 olarak yazılır.
ALTER TABLE "pos_deliveries" ALTER COLUMN "commission_bp" DROP NOT NULL;

-- Bugüne dek kanal ayarında oran girilmeyince 0 yazılıyordu; pazaryeri siparişindeki
-- 0 "girilmedi" demektir. Sıfırdan farklı kayıtlı oranlara dokunulmaz.
ALTER TABLE "pos_deliveries" NO FORCE ROW LEVEL SECURITY;
UPDATE "pos_deliveries" SET "commission_bp" = NULL
WHERE "commission_bp" = 0 AND "channel" IN ('GETIR', 'YEMEKSEPETI', 'DELIVERY_HERO', 'TRENDYOL', 'MIGROS', 'FUUDY');
ALTER TABLE "pos_deliveries" FORCE ROW LEVEL SECURITY;

-- Oranın geçmişi: `valid_from` gününden bir sonraki satıra kadar geçerlidir.
CREATE TABLE "pos_channel_commissions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "platform" TEXT NOT NULL,
    "valid_from" DATE NOT NULL,
    "rate_bp" INTEGER,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pos_channel_commissions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pos_channel_commissions_rate_check" CHECK ("rate_bp" BETWEEN 0 AND 10000),
    CONSTRAINT "pos_channel_commissions_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pos_channel_commissions_day_key" ON "pos_channel_commissions"("branch_id", "platform", "valid_from");
CREATE INDEX "pos_channel_commissions_account_id_branch_id_idx" ON "pos_channel_commissions"("account_id", "branch_id");
ALTER TABLE "pos_channel_commissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_channel_commissions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_channel_commissions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
