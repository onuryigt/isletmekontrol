-- Cila 4: çıkışı unutulmuş giriş kayıtları. Kişi 14 saatten uzun açık
-- kalan kaydıyla yeniden giriş yaptığında eski kayıt kendiliğinden
-- kapatılır (süresi sıfır) ve yönetici düzeltene kadar işaretli kalır.
ALTER TABLE "attendance_records" ADD COLUMN "clock_out_missing" BOOLEAN NOT NULL DEFAULT false;
