-- Uygulamadan eve servis: üyenin kendi yazdığı adres, telefon ve not siparişinde şifreli durur, saklama süresi dolunca silinir.
-- Müşteri kartındaki adres kasadan değişebilir ve başkasının olabilir; üyeye yalnız kendi yazdığı gösterilir.
-- home_card_id: müşteri kartını bu sipariş açtıysa o kart; üye silinince kart da silinir.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE mobile_orders IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Uygulama siparişleri kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;
ALTER TABLE mobile_orders
  ADD COLUMN home_cipher text,
  ADD COLUMN home_until timestamp(3),
  ADD COLUMN home_card_id uuid;
CREATE INDEX mobile_orders_home_until_idx ON mobile_orders(home_until) WHERE home_cipher IS NOT NULL;

-- Saatin işleyeceği hesaplar: ek olarak süresi dolmuş adres.
CREATE OR REPLACE FUNCTION mobile_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT account_id FROM mobile_push_campaigns WHERE status IN ('QUEUED', 'SENDING') OR (status = 'DRAFT' AND scheduled_at <= now() AT TIME ZONE 'UTC')
  UNION
  SELECT account_id FROM mobile_auto_rules WHERE active
  UNION
  SELECT account_id FROM mobile_gift_redemptions WHERE status = 'ISSUED' AND expires_at < now() AT TIME ZONE 'UTC'
  UNION
  SELECT account_id FROM mobile_orders WHERE kind = 'PICKUP' AND ready_notified_at IS NULL AND created_at > (now() AT TIME ZONE 'UTC') - interval '2 days'
  UNION
  SELECT account_id FROM mobile_payments WHERE status = 'PAID' AND ticket_id IS NOT NULL AND posted_at IS NULL AND created_at > (now() AT TIME ZONE 'UTC') - interval '2 days'
  UNION
  SELECT account_id FROM mobile_payments WHERE status = 'PENDING' OR (status = 'PAID' AND request_id IS NOT NULL AND ticket_id IS NULL)
  UNION
  SELECT account_id FROM mobile_payment_refunds WHERE status = 'PENDING'
  UNION
  SELECT account_id FROM mobile_orders WHERE home_cipher IS NOT NULL AND home_until <= now() AT TIME ZONE 'UTC'
$$;
REVOKE ALL ON FUNCTION mobile_due_accounts() FROM PUBLIC;
