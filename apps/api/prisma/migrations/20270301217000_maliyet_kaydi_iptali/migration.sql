-- Elle girilen maliyet kaydının izli iptali: kim, ne zaman, neden; ve kayıttan önceki maliyetin tarihi.
-- Sütunlar boş bırakılabilir: tablo yeniden yazılmaz.
--
-- Kilit kısa beklenir, alınamazsa bırakılıp yeniden denenir: stok girişi beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_cost_records IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Maliyet geçmişi kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE stock_cost_records
  ADD COLUMN previous_cost_at date,
  ADD COLUMN cancelled_at timestamp(3),
  ADD COLUMN cancelled_by_id uuid,
  ADD COLUMN cancelled_by_name text,
  ADD COLUMN cancel_reason text;
