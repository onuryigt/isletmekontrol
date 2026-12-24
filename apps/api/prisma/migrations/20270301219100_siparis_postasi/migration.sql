-- Siparişin tedarikçiye e-postayla gönderim denemeleri ve sonuçları. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, purchase_orders IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Sipariş tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE purchase_order_mails (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  order_id uuid NOT NULL,
  to_email text NOT NULL,
  status text NOT NULL DEFAULT 'SENDING',
  error_code text,
  requested_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at timestamp(3),
  CONSTRAINT purchase_order_mails_status_check CHECK (status IN ('SENDING', 'SENT', 'FAILED', 'UNKNOWN')),
  CONSTRAINT purchase_order_mails_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT purchase_order_mails_account_id_order_id_fkey FOREIGN KEY (account_id, order_id) REFERENCES purchase_orders(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX purchase_order_mails_account_id_idx ON purchase_order_mails(account_id);
CREATE INDEX purchase_order_mails_order_id_created_at_idx ON purchase_order_mails(order_id, created_at);
-- Bir siparişin aynı anda tek gönderimi olur.
CREATE UNIQUE INDEX purchase_order_mails_sending_key ON purchase_order_mails(order_id) WHERE status = 'SENDING';
ALTER TABLE purchase_order_mails ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_order_mails FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON purchase_order_mails
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
