-- Dış sisteme olay bildirimi: alıcı adresleri ve gönderim kuyruğu (docs/sozlesme/dis-olay-bildirimi.md).
-- Yalnız yeni tablo ekler. Hesap tablosunun kilidi (yabancı anahtar için) kısa beklenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Hesap tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE webhook_endpoints (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  name text NOT NULL,
  url text NOT NULL,
  events text[] NOT NULL,
  branch_ids uuid[] NOT NULL DEFAULT '{}',
  secret_enc text,
  previous_secret_enc text,
  previous_secret_until timestamp(3),
  active boolean NOT NULL DEFAULT true,
  paused_reason text CONSTRAINT webhook_endpoints_paused_reason_check CHECK (paused_reason IN ('MANUAL','FAILING')),
  consecutive_failures integer NOT NULL DEFAULT 0,
  failing_since timestamp(3),
  blocked_until timestamp(3),
  last_attempt_at timestamp(3),
  last_success_at timestamp(3),
  created_by_id uuid,
  created_by_name text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  archived_at timestamp(3),
  CONSTRAINT webhook_endpoints_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX webhook_endpoints_account_id_id_key ON webhook_endpoints(account_id, id);
ALTER TABLE webhook_endpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_endpoints FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON webhook_endpoints
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  endpoint_id uuid NOT NULL,
  event_id uuid NOT NULL,
  event text NOT NULL,
  branch_id uuid,
  sale_id uuid,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CONSTRAINT webhook_deliveries_status_check CHECK (status IN ('PENDING','DELIVERED','FAILED','CANCELLED')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamp(3),
  attempt_log jsonb NOT NULL DEFAULT '[]',
  delivered_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT webhook_deliveries_endpoint_fkey FOREIGN KEY (account_id, endpoint_id) REFERENCES webhook_endpoints(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX webhook_deliveries_account_id_endpoint_id_created_at_idx ON webhook_deliveries(account_id, endpoint_id, created_at);
CREATE INDEX webhook_deliveries_created_at_idx ON webhook_deliveries(created_at);
-- Satış silinse de iz kalır; yabancı anahtar yoktur. Duyurulmuş fiş mi sorusu bu dizinden okunur.
CREATE INDEX webhook_deliveries_sale_id_idx ON webhook_deliveries(sale_id) WHERE sale_id IS NOT NULL;
-- Kuyruk: yalnız bekleyenler. Gönderilmiş satır dizinde yer tutmaz.
CREATE INDEX webhook_deliveries_pending_idx ON webhook_deliveries(endpoint_id, next_attempt_at) WHERE status = 'PENDING';
CREATE INDEX webhook_deliveries_failed_idx ON webhook_deliveries(endpoint_id, created_at) WHERE status = 'FAILED';
ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON webhook_deliveries
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Gönderimi süren zamanlayıcı bütün hesapları gezer; yalnız kimlikleri görür. En uzun bekleyen alıcı öne gelir.
CREATE FUNCTION webhook_due_endpoints(at_time timestamp, max_rows integer)
  RETURNS TABLE (account_id uuid, endpoint_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT e.account_id, e.id FROM webhook_endpoints e
    WHERE e.active AND e.archived_at IS NULL AND (e.blocked_until IS NULL OR e.blocked_until <= at_time)
      AND EXISTS (SELECT FROM webhook_deliveries d WHERE d.endpoint_id = e.id AND d.status = 'PENDING' AND d.next_attempt_at <= at_time)
    ORDER BY e.last_attempt_at NULLS FIRST
    LIMIT max_rows
  $$;
REVOKE ALL ON FUNCTION webhook_due_endpoints(timestamp, integer) FROM PUBLIC;

-- Olay içeriği süresiz tutulmaz. Parça parça silinir ki tablo uzun kilitli kalmasın.
CREATE FUNCTION webhook_deliveries_prune(before timestamp)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS
  $$
  DECLARE n integer;
  BEGIN
    DELETE FROM webhook_deliveries WHERE id IN (SELECT id FROM webhook_deliveries WHERE created_at < before ORDER BY created_at LIMIT 10000);
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END
  $$;
REVOKE ALL ON FUNCTION webhook_deliveries_prune(timestamp) FROM PUBLIC;
