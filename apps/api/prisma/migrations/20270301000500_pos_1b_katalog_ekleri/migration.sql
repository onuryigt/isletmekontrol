-- POS-1b: satış kataloğu ekleri (docs/pos-1b.md): ödeme yöntemi bayrakları,
-- alt kategori ve "satış ekranında göster", ürün görseli, satış birimi
-- (adet/kg), ek barkodlar, çok dilli ad, ileri tarihli fiyat.

-- AlterTable
ALTER TABLE "pos_menu_categories" ADD COLUMN     "name_i18n" JSONB,
ADD COLUMN     "parent_id" UUID,
ADD COLUMN     "show_on_pos" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "pos_menu_items" ADD COLUMN     "image_key" TEXT,
ADD COLUMN     "name_i18n" JSONB,
ADD COLUMN     "sale_unit" TEXT NOT NULL DEFAULT 'PIECE';

-- AlterTable
ALTER TABLE "pos_payment_methods" ADD COLUMN     "allow_close_without_integration" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "open_drawer" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "print_receipt" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "show_change_calculator" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "terminal_type" TEXT NOT NULL DEFAULT 'NONE';

-- Var olan yöntemler: nakit çekmeceyi açar ve para üstünü hesaplar (POS-1'deki
-- davranış korunur), kart POS cihazına kart olarak gider.
UPDATE "pos_payment_methods" SET "terminal_type" = 'CASH', "open_drawer" = true, "show_change_calculator" = true WHERE "kind" = 'CASH';
UPDATE "pos_payment_methods" SET "terminal_type" = 'CARD', "print_receipt" = true WHERE "kind" = 'CARD';

-- CreateTable
CREATE TABLE "pos_menu_item_barcodes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "barcode" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_menu_item_barcodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_menu_price_schedules" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "branch_id" UUID,
    "price" INTEGER NOT NULL,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "reason" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "applied_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_menu_price_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_menu_item_barcodes_account_id_idx" ON "pos_menu_item_barcodes"("account_id");

-- CreateIndex
CREATE INDEX "pos_menu_item_barcodes_item_id_idx" ON "pos_menu_item_barcodes"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_menu_item_barcodes_business_id_barcode_key" ON "pos_menu_item_barcodes"("business_id", "barcode");

-- CreateIndex
CREATE INDEX "pos_menu_price_schedules_account_id_idx" ON "pos_menu_price_schedules"("account_id");

-- CreateIndex
CREATE INDEX "pos_menu_price_schedules_business_id_effective_from_idx" ON "pos_menu_price_schedules"("business_id", "effective_from");

-- CreateIndex
CREATE INDEX "pos_menu_price_schedules_item_id_idx" ON "pos_menu_price_schedules"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_menu_price_schedules_account_id_id_key" ON "pos_menu_price_schedules"("account_id", "id");

-- Aynı ürün ve şube için aynı anda bekleyen iki fiyat olmaz.
CREATE UNIQUE INDEX "pos_menu_price_schedules_pending_key" ON "pos_menu_price_schedules"("item_id", COALESCE("branch_id", '00000000-0000-0000-0000-000000000000'::uuid), "effective_from") WHERE "applied_at" IS NULL AND "cancelled_at" IS NULL;

-- AddForeignKey
ALTER TABLE "pos_menu_categories" ADD CONSTRAINT "pos_menu_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "pos_menu_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_item_barcodes" ADD CONSTRAINT "pos_menu_item_barcodes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_item_barcodes" ADD CONSTRAINT "pos_menu_item_barcodes_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_item_barcodes" ADD CONSTRAINT "pos_menu_item_barcodes_account_id_item_id_fkey" FOREIGN KEY ("account_id", "item_id") REFERENCES "pos_menu_items"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_price_schedules" ADD CONSTRAINT "pos_menu_price_schedules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_price_schedules" ADD CONSTRAINT "pos_menu_price_schedules_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_price_schedules" ADD CONSTRAINT "pos_menu_price_schedules_account_id_item_id_fkey" FOREIGN KEY ("account_id", "item_id") REFERENCES "pos_menu_items"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_menu_item_barcodes', 'pos_menu_price_schedules']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;
