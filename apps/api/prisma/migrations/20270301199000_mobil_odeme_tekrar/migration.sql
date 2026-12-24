-- Uygulama ödemesi ve iadesi: aynı para iki kez alınmaz, iki kez verilmez; yanıt kaybolsa da sonuç bellidir
-- (docs/sozlesme/musteri-odeme-tekrar.md).
--
-- * Ödeme sağlayıcıya gitmeden önce PENDING yazılır; satırın kimliği sağlayıcıya giden istek kimliğidir.
-- * İade tutarı sağlayıcıya gitmeden önce ayrılır; iade satırının kimliği sağlayıcıya giden istek kimliğidir.
--
-- Kilit kısa beklenir, alınamazsa yeniden denenir: satış beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE mobile_payments, mobile_payment_refunds IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Uygulama ödemeleri kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Siparişin istek kimliği: bir siparişin aynı anda tek bekleyen ya da alınmış ödemesi olur; reddedilenden sonra yeniden denenebilir.
ALTER TABLE mobile_payments ADD COLUMN request_id UUID;
CREATE UNIQUE INDEX mobile_payments_request_live_key ON mobile_payments(account_id, request_id) WHERE status IN ('PENDING', 'PAID');
-- Adisyondan ödemeye giden yol (kasada iade, aynı masanın öbür ödemesi) ve saatin dakikada bir aradığı açık ödemeler.
CREATE INDEX mobile_payments_ticket_idx ON mobile_payments(ticket_id) WHERE ticket_id IS NOT NULL;
CREATE INDEX mobile_payments_open_idx ON mobile_payments(account_id) WHERE status = 'PENDING' OR (status = 'PAID' AND request_id IS NOT NULL AND ticket_id IS NULL);
ALTER TABLE mobile_payments DROP CONSTRAINT mobile_payments_status_check;
ALTER TABLE mobile_payments ADD CONSTRAINT mobile_payments_status_check CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'REFUNDED', 'CANCELLED'));

-- PENDING: sağlayıcı yanıtı bekleniyor. FAILED: adisyonda iade edildi, sağlayıcı reddetti (tutar borç durur).
-- CANCELLED: sağlayıcı reddetti, ayrılan tutar geri bırakıldı.
ALTER TABLE mobile_payment_refunds
  ADD COLUMN status TEXT NOT NULL DEFAULT 'DONE',
  ADD COLUMN error TEXT,
  ADD COLUMN attempted_at TIMESTAMP(3),
  ADD COLUMN settled_at TIMESTAMP(3),
  ADD COLUMN declines INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN close_action TEXT,
  ADD COLUMN client_request_id UUID;
ALTER TABLE mobile_payment_refunds ADD CONSTRAINT mobile_payment_refunds_status_check CHECK (status IN ('PENDING', 'DONE', 'FAILED', 'CANCELLED'));
ALTER TABLE mobile_payment_refunds ADD CONSTRAINT mobile_payment_refunds_close_check CHECK (close_action IS NULL OR close_action IN ('REFUND', 'CANCEL'));
CREATE UNIQUE INDEX mobile_payment_refunds_request_key ON mobile_payment_refunds(account_id, client_request_id);
CREATE INDEX mobile_payment_refunds_open_idx ON mobile_payment_refunds(account_id) WHERE status = 'PENDING';

-- Saatin işleyeceği hesaplar: ek olarak sonucu bekleyen ödeme ve iade, siparişi açılamamış ödeme.
CREATE OR REPLACE FUNCTION mobile_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT account_id FROM mobile_push_campaigns WHERE status IN ('QUEUED', 'SENDING')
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
$$;
REVOKE ALL ON FUNCTION mobile_due_accounts() FROM PUBLIC;
