-- Yemek platformuna giden isteklerin kaydı: ne zaman, hangi sipariş, neden olmadı (docs/sozlesme/platform-istek-kaydi.md).
-- Yeni tablo; eski sürüm okumaz ve yazmaz. Müşteri bilgisi, tutar ve anahtar yazılmaz.
-- Yabancı anahtarlar dolu tabloları kısa kilitler; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Hesap ve şube tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_channel_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL CONSTRAINT pos_channel_requests_account_id_fkey REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  branch_id uuid NOT NULL,
  platform text NOT NULL,
  kind text NOT NULL CONSTRAINT pos_channel_requests_kind_check CHECK (kind IN ('TEST','ORDERS','CANCELLATIONS','ACCEPT','REJECT','STATUS','HISTORY','REFUNDS','COURIER')),
  ok boolean NOT NULL,
  code text,
  message text,
  order_refs text[] NOT NULL DEFAULT '{}',
  duration_ms integer NOT NULL,
  repeats integer NOT NULL DEFAULT 1,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pos_channel_requests_branch_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pos_channel_requests_account_id_last_at_idx ON pos_channel_requests(account_id, last_at);
CREATE INDEX pos_channel_requests_last_idx ON pos_channel_requests(branch_id, platform, kind, last_at);
CREATE INDEX pos_channel_requests_last_at_idx ON pos_channel_requests(last_at);

ALTER TABLE pos_channel_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_channel_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_channel_requests
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Parça parça silinir ki tablo uzun kilitli kalmasın.
CREATE FUNCTION pos_channel_requests_prune(before timestamp)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS
  $$
  DECLARE n integer;
  BEGIN
    DELETE FROM pos_channel_requests WHERE id IN (SELECT id FROM pos_channel_requests WHERE last_at < before ORDER BY last_at LIMIT 10000);
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END
  $$;
REVOKE ALL ON FUNCTION pos_channel_requests_prune(timestamp) FROM PUBLIC;
