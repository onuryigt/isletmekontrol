-- Kesintide yapılan işlem sonradan gelir. Kampanya, kaydın yazıldığı ana değil siparişin verildiği ana bakar.
-- "created_at" değişmez: günlük sınır, taslak kalem denetimi, sıralama ve raporlar ona bağlıdır.
ALTER TABLE "pos_ticket_lines" ADD COLUMN "ordered_at" TIMESTAMP(3);
-- Kampanyaların bu adisyonda en son hesaplandığı an; sonraki hesap bundan geriye gidemez.
ALTER TABLE "pos_tickets" ADD COLUMN "promo_at" TIMESTAMP(3);
