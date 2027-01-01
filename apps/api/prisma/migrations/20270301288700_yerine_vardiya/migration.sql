-- Gelmeyen kişinin kalan saatleri için yazılan vardiya: hangi vardiyanın yerine. Eski sürüm okumaz ve yazmaz.
ALTER TABLE "shifts" ADD COLUMN "covers_shift_id" UUID;
CREATE UNIQUE INDEX "shifts_covers_shift_id_key" ON "shifts"("covers_shift_id");
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_covers_shift_id_fkey" FOREIGN KEY ("covers_shift_id") REFERENCES "shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
