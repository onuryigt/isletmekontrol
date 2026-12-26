-- isletme-48: girilmemiş komisyon oranı yüzde 0 sayılmaz; oran başlangıç
-- tarihiyle saklanır, her sipariş kendi gününün oranını taşır.

-- Pazaryeri siparişindeki 0 bugüne dek "girilmedi" demekti; öyle kalır. Gerçek
-- yüzde 0 bu işaretle ayrılır. Eski satırlar değişmez ve oran sütunu boşalmaz:
-- geçiş sırasında ya da geri dönüşte çalışan eski sürüm satırları okuyabilir.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_deliveries IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Paket tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE "pos_deliveries" ADD COLUMN "commission_zero" BOOLEAN NOT NULL DEFAULT false;
