-- İşletme ayarı: açıkken panelden girilen fiyatlar hemen geçmez, açık fiyat
-- versiyonu taslağına yazılır.
ALTER TABLE "pos_settings" ADD COLUMN "price_versioning" BOOLEAN NOT NULL DEFAULT false;
