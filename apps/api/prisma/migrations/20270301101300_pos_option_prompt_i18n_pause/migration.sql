-- Seçim grubu ve menü bölümünde soru metninin diğer dillerdeki karşılığı;
-- seçim grubunda "geçici kapalı" (arşivlemeden satıştan çekme). Yeni tablo yok,
-- mevcut RLS politikaları satırları zaten kapsar.

-- AlterTable
ALTER TABLE "pos_option_groups" ADD COLUMN     "prompt_i18n" JSONB,
ADD COLUMN     "paused_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "pos_set_menu_slots" ADD COLUMN     "prompt_i18n" JSONB;
