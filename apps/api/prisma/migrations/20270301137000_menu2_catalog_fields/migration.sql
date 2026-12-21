-- menu2: katalog eksikleri. Kategori düzeyinde QR/kiosk görünürlüğü ve
-- varsayılan servis sırası; üründe servis sırası, favori, katalog açıklaması
-- (çok dilli), alerjen, kalori ve ayrı kiosk görseli; seçim grubunu satış
-- kategorisinden doldurma; fiyat versiyonu kaleminde ve ileri tarihli fiyatta
-- kanal (paket servis) fiyatı. Yeni tablo yok; mevcut RLS politikaları kapsar.

-- AlterTable
ALTER TABLE "pos_menu_categories" ADD COLUMN "show_on_qr" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "show_on_kiosk" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "course_no" INTEGER;

ALTER TABLE "pos_menu_categories" ADD CONSTRAINT "pos_menu_categories_course_no_check"
  CHECK ("course_no" IS NULL OR ("course_no" BETWEEN 1 AND 9));

-- AlterTable
ALTER TABLE "pos_menu_items" ADD COLUMN "course_no" INTEGER,
ADD COLUMN "favorite" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "description" TEXT,
ADD COLUMN "description_i18n" JSONB,
ADD COLUMN "allergens" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "calories" INTEGER,
ADD COLUMN "kiosk_image_key" TEXT;

ALTER TABLE "pos_menu_items" ADD CONSTRAINT "pos_menu_items_course_no_check"
  CHECK ("course_no" IS NULL OR ("course_no" BETWEEN 1 AND 9));
ALTER TABLE "pos_menu_items" ADD CONSTRAINT "pos_menu_items_calories_check"
  CHECK ("calories" IS NULL OR ("calories" BETWEEN 0 AND 20000));

-- AlterTable
ALTER TABLE "pos_option_groups" ADD COLUMN "source_category_id" UUID;
ALTER TABLE "pos_option_groups" ADD CONSTRAINT "pos_option_groups_source_category_id_fkey"
  FOREIGN KEY ("source_category_id") REFERENCES "pos_menu_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "pos_options" ADD COLUMN "source_item_id" UUID;
ALTER TABLE "pos_options" ADD CONSTRAINT "pos_options_source_item_id_fkey"
  FOREIGN KEY ("source_item_id") REFERENCES "pos_menu_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "pos_options_source_item_id_idx" ON "pos_options"("source_item_id");

-- AlterTable
ALTER TABLE "pos_price_version_items" ADD COLUMN "channel" TEXT;
ALTER TABLE "pos_menu_price_schedules" ADD COLUMN "channel" TEXT;
