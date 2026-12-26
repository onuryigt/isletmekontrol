-- Masadaki kadın, erkek ve çocuk sayısı: {women, men, children}. Girilmediyse boştur; toplam `guest_count` sütunundadır.
ALTER TABLE "pos_tickets" ADD COLUMN "guest_mix" JSONB;
