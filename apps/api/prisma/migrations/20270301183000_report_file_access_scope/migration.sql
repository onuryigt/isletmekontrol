-- Hazır rapor dosyasının hangi şubeleri (ve hangi ek izni) kapsadığı: indirirken
-- kişinin bugünkü erişimi buna göre denetlenir. Boş değer, kapsamı bilinmeyen
-- eski dosyadır; onlar en geç 7 gün içinde silinir, geriye dönük doldurulmaz.
-- İçerik: { "branchIds": string[], "permission": string | null }
--
-- Yıkıcı değildir. Satır düzeyi güvenlik tabloda zaten zorunlu.
-- Geri almak için: ALTER TABLE "report_files" DROP COLUMN "access_scope";
ALTER TABLE "report_files" ADD COLUMN "access_scope" JSONB;
