-- Misafirin rezervasyon haberleri için bıraktığı e-posta. Ayrı tabloda durur: ziyaretten bir gün sonra satır silinir.
-- Dış anahtar rezervasyon tablosunu kısa süre kilitler; uzun işlem varsa beklemeden bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, pos_reservations IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Rezervasyonlar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_reservation_mails (
  reservation_id UUID NOT NULL,
  account_id UUID NOT NULL,
  email_cipher TEXT NOT NULL,
  lang TEXT NOT NULL,
  sent_key TEXT,
  reminded_for TIMESTAMP(3),
  tries SMALLINT NOT NULL DEFAULT 0,
  retry_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pos_reservation_mails_pkey PRIMARY KEY (reservation_id),
  CONSTRAINT pos_reservation_mails_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_reservation_mails_reservation_id_fkey FOREIGN KEY (reservation_id) REFERENCES pos_reservations(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pos_reservation_mails_account_id_idx ON pos_reservation_mails(account_id);

ALTER TABLE pos_reservation_mails ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_reservation_mails FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_reservation_mails
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcı hesap bağlamı olmadan çalışır: yalnız haberi ya da silinme zamanı gelmiş kayıtların kimlikleri.
-- `sent_key` son haberi verilen durumdur (durum|başlangıç|kişi); kod aynı anahtarı kurar.
CREATE FUNCTION pos_reservation_mail_due(at_time timestamp) RETURNS TABLE (account_id uuid, reservation_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.account_id, m.reservation_id
  FROM pos_reservation_mails m JOIN pos_reservations r ON r.id = m.reservation_id
  WHERE r.ends_at < at_time - interval '1 day'
    OR ((m.retry_at IS NULL OR m.retry_at <= at_time) AND r.starts_at > at_time AND (
      (r.status IN ('CONFIRMED', 'REJECTED', 'CANCELLED')
        AND m.sent_key IS DISTINCT FROM r.status || '|' || to_char(r.starts_at, 'YYYY-MM-DD"T"HH24:MI') || '|' || r.party_size)
      OR (r.status = 'CONFIRMED' AND r.starts_at <= at_time + interval '1 day' AND m.reminded_for IS DISTINCT FROM r.starts_at)))
  ORDER BY m.account_id, r.starts_at
$$;
REVOKE ALL ON FUNCTION pos_reservation_mail_due(timestamp) FROM PUBLIC;
