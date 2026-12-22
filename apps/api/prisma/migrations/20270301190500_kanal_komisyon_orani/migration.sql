-- isletme-48: girilmemiş komisyon oranı yüzde 0 sayılmaz; oran başlangıç
-- tarihiyle saklanır, her sipariş kendi gününün oranını taşır.

-- Pazaryeri siparişindeki 0 bugüne dek "girilmedi" demekti; öyle kalır. Gerçek
-- yüzde 0 bu işaretle ayrılır. Eski satırlar değişmez ve oran sütunu boşalmaz:
-- geçiş sırasında ya da geri dönüşte çalışan eski sürüm satırları okuyabilir.
ALTER TABLE "pos_deliveries" ADD COLUMN "commission_zero" BOOLEAN NOT NULL DEFAULT false;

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
