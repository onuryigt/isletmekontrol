-- POS-2b: seçenek ekleri (docs/pos-2b.md): opsiyonları adet boyunca dağıtma,
-- menüyü fişte tek satır basma bayrağı, koşullu seçim grubu, seçenek/grup/
-- menü bölümü adlarında çok dil.

-- AlterTable
ALTER TABLE "pos_menu_items" ADD COLUMN     "print_as_single_line" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "split_options_per_unit" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "pos_menu_item_option_groups" ADD COLUMN     "show_when_option_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- AlterTable
ALTER TABLE "pos_option_groups" ADD COLUMN     "name_i18n" JSONB;

-- AlterTable
ALTER TABLE "pos_options" ADD COLUMN     "name_i18n" JSONB;

-- AlterTable
ALTER TABLE "pos_set_menu_slots" ADD COLUMN     "name_i18n" JSONB;

-- Satış raporundan adisyona (satış adetlerinde "Menü ek ücreti").
CREATE INDEX "pos_tickets_sale_id_idx" ON "pos_tickets"("sale_id");
