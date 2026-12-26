-- Menüde olmayan ürün satışının terminalde son kapandığı an. Boş: hiç kapanmadı.
ALTER TABLE "pos_terminals" ADD COLUMN "custom_items_off_at" TIMESTAMP(3);
