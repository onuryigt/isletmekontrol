-- Müşterinin kasadaki adisyonları dizinden bulunur (telefon özeti ya da üye kartı). Müşterisi olmayan adisyon dizine girmez.
-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir, açık satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_tickets IN SHARE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Adisyonlar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE INDEX pos_tickets_branch_id_customer_ref_idx ON pos_tickets(branch_id, customer_ref) WHERE customer_ref IS NOT NULL;
