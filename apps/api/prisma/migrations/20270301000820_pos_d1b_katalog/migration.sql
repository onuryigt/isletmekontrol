-- D1b (geriye dönük düzeltme): kategori tipi ve görseli, ciro dışı satış,
-- toplu fiyat değişikliğinin tek adımda geri alınması.

-- Kategori tipi: MAIN (ana ürünler), EXTRA (ekstralar), EXCLUDED (ciro dışı).
ALTER TABLE "pos_menu_categories" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'MAIN',
ADD COLUMN "image_key" TEXT;

-- Ciro dışı satış: satırda işaret, fişte toplamı (fiş toplamına dahildir, ciroya girmez).
ALTER TABLE "sales" ADD COLUMN "non_revenue_total" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "sale_items" ADD COLUMN "non_revenue" BOOLEAN NOT NULL DEFAULT false;

-- Toplu fiyat değişikliği (geri alma için önceki hâl).
CREATE TABLE "pos_price_batches" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "reason" TEXT,
    "effective_from" TIMESTAMP(3),
    "entries" JSONB NOT NULL,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "undone_at" TIMESTAMP(3),
    "undone_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_price_batches_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pos_price_batches_account_id_idx" ON "pos_price_batches"("account_id");
CREATE INDEX "pos_price_batches_business_id_created_at_idx" ON "pos_price_batches"("business_id", "created_at");

ALTER TABLE "pos_price_batches" ADD CONSTRAINT "pos_price_batches_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_price_batches" ADD CONSTRAINT "pos_price_batches_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "pos_price_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_price_batches" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_price_batches" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
