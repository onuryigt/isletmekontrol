-- k-cihaz: numaratör ses düzeyi, tekrar sayısı ve panoya özel logo.
ALTER TABLE "pos_order_boards" ADD COLUMN "sound_volume" INTEGER NOT NULL DEFAULT 80;
ALTER TABLE "pos_order_boards" ADD COLUMN "sound_repeat" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "pos_order_boards" ADD COLUMN "logo_key" TEXT;
ALTER TABLE "pos_order_boards" ADD COLUMN "logo_mime" TEXT;
ALTER TABLE "pos_order_boards" ADD CONSTRAINT "pos_order_boards_sound_volume_check" CHECK ("sound_volume" BETWEEN 10 AND 100);
ALTER TABLE "pos_order_boards" ADD CONSTRAINT "pos_order_boards_sound_repeat_check" CHECK ("sound_repeat" BETWEEN 1 AND 3);
-- Ses türleri 4'ten 10'a (tarayıcıda üretilir; dosya yok).
ALTER TABLE "pos_order_boards" DROP CONSTRAINT "pos_order_boards_sound_kind_check";
ALTER TABLE "pos_order_boards" ADD CONSTRAINT "pos_order_boards_sound_kind_check" CHECK ("sound_kind" IN ('BELL', 'CHIME', 'DING', 'TRIPLE', 'DOORBELL', 'MARIMBA', 'ARPEGGIO', 'FANFARE', 'GONG', 'SWEEP'));
