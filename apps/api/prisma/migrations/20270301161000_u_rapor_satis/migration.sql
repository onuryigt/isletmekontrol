-- Üstünlük turu, u-rapor-satis ekibi.
--
-- sales_report_settings: hesabın satış raporu eşikleri ve ödeme kesinti
-- oranları (hesap başına tek satır).
--   payment_fees            [{ "label": "Kredi Kartı", "rateBp": 175 }] — ödeme
--                           yöntemi başına POS sağlayıcısının kesinti oranı
--                           (onbinde bir; 175 = %1,75). Net tahsilat bundan hesaplanır.
--   discount_staff_rate_bp  Personel başına indirim oranı eşiği (indirim / indirim öncesi tutar).
--   discount_staff_amount   Personel başına dönemdeki indirim tutarı eşiği (kuruş).
--   treat_factor_bp         Olağandışı ikram eşiği: ortalamanın katı (onbinde bir; 20000 = 2 kat).
--   treat_min               Olağandışı ikramda en az tutar (kuruş).
--   staff_hour_min          Personel-saat başı ciroda alt eşik (kuruş / saat).
CREATE TABLE "sales_report_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "payment_fees" JSONB NOT NULL DEFAULT '[]',
    "discount_staff_rate_bp" INTEGER,
    "discount_staff_amount" INTEGER,
    "treat_factor_bp" INTEGER,
    "treat_min" INTEGER,
    "staff_hour_min" INTEGER,
    "updated_by_name" VARCHAR(200),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_report_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sales_report_settings_fees_check" CHECK (jsonb_typeof("payment_fees") = 'array'),
    CONSTRAINT "sales_report_settings_discount_rate_check" CHECK ("discount_staff_rate_bp" IS NULL OR ("discount_staff_rate_bp" > 0 AND "discount_staff_rate_bp" <= 10000)),
    CONSTRAINT "sales_report_settings_discount_amount_check" CHECK ("discount_staff_amount" IS NULL OR "discount_staff_amount" > 0),
    CONSTRAINT "sales_report_settings_treat_factor_check" CHECK ("treat_factor_bp" IS NULL OR ("treat_factor_bp" >= 10000 AND "treat_factor_bp" <= 100000)),
    CONSTRAINT "sales_report_settings_treat_min_check" CHECK ("treat_min" IS NULL OR "treat_min" >= 0),
    CONSTRAINT "sales_report_settings_staff_hour_check" CHECK ("staff_hour_min" IS NULL OR "staff_hour_min" > 0)
);

CREATE UNIQUE INDEX "sales_report_settings_account_id_key" ON "sales_report_settings"("account_id");

ALTER TABLE "sales_report_settings" ADD CONSTRAINT "sales_report_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "sales_report_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sales_report_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sales_report_settings" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
