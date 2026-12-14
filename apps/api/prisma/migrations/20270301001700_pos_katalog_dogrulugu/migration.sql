-- Boş tercih üst kategoriden devralınır.
ALTER TABLE "pos_menu_categories" ADD COLUMN "print_label" BOOLEAN;
ALTER TABLE "pos_menu_items" ADD COLUMN "print_label" BOOLEAN;
ALTER TABLE "product_report_groups" ADD COLUMN "report_type" TEXT NOT NULL DEFAULT 'PRODUCT'
  CHECK ("report_type" IN ('PRODUCT', 'OPTION', 'BOTH'));
