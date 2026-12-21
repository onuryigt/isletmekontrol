-- Panel dili: hesabın varsayılan ve etkin dilleri, kişinin kendi seçimi.
-- Yeni tablo yok; mevcut tabloların satır güvenliği geçerli.
ALTER TABLE "accounts" ADD COLUMN "default_language" TEXT NOT NULL DEFAULT 'tr';
ALTER TABLE "accounts" ADD COLUMN "languages" TEXT[] DEFAULT ARRAY['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar']::TEXT[];
ALTER TABLE "memberships" ADD COLUMN "language" TEXT;
