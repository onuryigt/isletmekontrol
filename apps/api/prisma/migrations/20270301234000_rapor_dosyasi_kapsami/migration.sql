-- Hazır rapor dosyasının hangi şubeleri (ve hangi ek izni) kapsadığı: indirirken
-- kişinin bugünkü erişimi buna göre denetlenir. Boş değer, kapsamı bilinmeyen
-- eski dosyadır; onlar en geç 7 gün içinde silinir, geriye dönük doldurulmaz.
-- İçerik: { "branchIds": string[], "permission": string | null, "cost": boolean }
--
-- Yıkıcı değildir. Satır düzeyi güvenlik tabloda zaten zorunlu.
-- Geri almak için: ALTER TABLE "report_files" DROP COLUMN "access_scope";
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE report_files IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Rapor dosyaları tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE "report_files" ADD COLUMN "access_scope" JSONB;
