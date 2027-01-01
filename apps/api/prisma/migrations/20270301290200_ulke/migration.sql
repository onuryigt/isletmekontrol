-- İşletmenin ülkesi: vergi numarası biçimi, KDV oranları ve saat dilimi önerisi buradan gelir.
-- Sabit varsayılanlı sütun; eski sürüm okumaz ve yazmaz, bugünkü bütün işletmeler Türkiye'dir.
ALTER TABLE "businesses" ADD COLUMN "country" TEXT NOT NULL DEFAULT 'TR';
