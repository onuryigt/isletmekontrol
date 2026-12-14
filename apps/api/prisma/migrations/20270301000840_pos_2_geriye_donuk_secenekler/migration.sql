-- POS-2 geriye dönük düzeltmeler (Kardo çizelgesi, 1.B): menü bölümüne
-- "geçici kapalı" bayrağı ve ürün bağında seçenek gizleme.

-- AlterTable
ALTER TABLE "pos_set_menu_slots" ADD COLUMN     "paused_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "pos_menu_item_option_groups" ADD COLUMN     "hidden_option_ids" UUID[] DEFAULT ARRAY[]::UUID[];
