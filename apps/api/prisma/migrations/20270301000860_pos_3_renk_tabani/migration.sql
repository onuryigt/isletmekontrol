-- POS-3 geriye dönük (D3-13): bölümün renk zamanlayıcısı tabanı.
-- OPENED: masa açılışından, LAST_ORDER: son siparişten; boş: işletme ayarı (varsayılan LAST_ORDER).
ALTER TABLE "pos_areas" ADD COLUMN "color_base" TEXT;
ALTER TABLE "pos_areas" ADD CONSTRAINT "pos_areas_color_base_check" CHECK ("color_base" IS NULL OR "color_base" IN ('OPENED', 'LAST_ORDER'));
