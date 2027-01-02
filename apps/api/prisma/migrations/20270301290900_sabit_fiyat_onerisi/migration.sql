-- Açık fiyatlı üründe geri çevrilen sabit fiyat önerisinin fiyatı. Boş kalabilir; eski sürüm okumaz ve yazmaz.
SET LOCAL lock_timeout = '5s';

ALTER TABLE "pos_menu_items" ADD COLUMN "kept_price" INTEGER;
