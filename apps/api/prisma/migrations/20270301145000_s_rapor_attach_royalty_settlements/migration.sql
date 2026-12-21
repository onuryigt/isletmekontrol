-- Son tur, s-rapor ekibi.
--
-- 1) report_subscriptions.attach_xlsx: abonelik e-postasına özetin XLSX eki
--    eklensin mi (varsayılan evet).
ALTER TABLE "report_subscriptions" ADD COLUMN "attach_xlsx" BOOLEAN NOT NULL DEFAULT true;

-- 2) branch_royalty_rates tarihli olur: her satır "valid_from" gününden
--    itibaren geçerlidir; bir gün için o güne kadarki en son satır kullanılır.
--    Mevcut oranlar bütün dönemlere uygulanıyordu; bu yüzden 2000-01-01'den
--    geçerli sayılır (davranış değişmez).
ALTER TABLE "branch_royalty_rates" ADD COLUMN "valid_from" DATE NOT NULL DEFAULT DATE '2000-01-01';
DROP INDEX "branch_royalty_rates_branch_id_key";
CREATE UNIQUE INDEX "branch_royalty_rates_branch_id_valid_from_key" ON "branch_royalty_rates"("branch_id", "valid_from");

-- 3) channel_settlements: paket platformunun bir dönem için gerçekten ödediği
--    hakediş (elle girilir). Kanal payları raporunda tahmini komisyonla
--    karşılaştırılır. Tutarlar kuruş.
CREATE TABLE "channel_settlements" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "platform" VARCHAR(120) NOT NULL,
    "period_from" DATE NOT NULL,
    "period_to" DATE NOT NULL,
    "gross_amount" INTEGER,
    "commission_amount" INTEGER,
    "payout_amount" INTEGER NOT NULL,
    "note" VARCHAR(500),
    "created_by_id" UUID,
    "created_by_name" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_settlements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "channel_settlements_period_check" CHECK ("period_from" <= "period_to"),
    CONSTRAINT "channel_settlements_platform_check" CHECK (length(btrim("platform")) > 0)
);

CREATE INDEX "channel_settlements_account_id_idx" ON "channel_settlements"("account_id");
CREATE INDEX "channel_settlements_branch_id_period_from_idx" ON "channel_settlements"("branch_id", "period_from");

ALTER TABLE "channel_settlements" ADD CONSTRAINT "channel_settlements_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "channel_settlements" ADD CONSTRAINT "channel_settlements_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "channel_settlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "channel_settlements" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "channel_settlements" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- 4) report_deliveries değiştirilemez: teslim kaydı yazıldıktan sonra
--    güncellenemez (abonelik silinince satırlar yine de silinir).
CREATE OR REPLACE FUNCTION report_deliveries_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Teslim kaydı değiştirilemez.' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER report_deliveries_no_update BEFORE UPDATE ON "report_deliveries"
  FOR EACH ROW EXECUTE FUNCTION report_deliveries_immutable();
