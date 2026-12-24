-- Rapor aboneliği: süzgeçli rapor, aylık gönderim, yarıda kalan gönderimin
-- izi ve gönderilen dosyaların saklanması. Yalnız ekler; var olan satır değişmez.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE report_subscriptions, report_deliveries IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Rapor aboneliği tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE report_subscriptions
  ADD COLUMN month_day integer,
  ADD COLUMN report_slug text,
  ADD COLUMN report_format text,
  ADD COLUMN report_params jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN run_at timestamp(3),
  ADD COLUMN run_claimed_at timestamp(3),
  ADD COLUMN run_attempts integer NOT NULL DEFAULT 0,
  DROP CONSTRAINT report_subscriptions_frequency_check,
  ADD CONSTRAINT report_subscriptions_frequency_check CHECK (frequency IN ('DAILY', 'WEEKLY', 'MONTHLY')) NOT VALID,
  ADD CONSTRAINT report_subscriptions_month_day_check CHECK (month_day IS NULL OR month_day BETWEEN 1 AND 31) NOT VALID,
  ADD CONSTRAINT report_subscriptions_report_check CHECK ((report_slug IS NULL) = (report_format IS NULL) AND (report_format IS NULL OR report_format IN ('csv', 'xlsx'))) NOT VALID;

ALTER TABLE report_deliveries
  DROP CONSTRAINT report_deliveries_status_check,
  ADD CONSTRAINT report_deliveries_status_check CHECK (status IN ('SENT', 'FAILED', 'SKIPPED', 'UNKNOWN')) NOT VALID;

-- E-postadan önce alınan hak: aynı dönem aynı kişiye iki kez gitmez. Teslim
-- kaydı yalnız eklendiği için gönderimin sürdüğü burada tutulur; sonucu
-- yazılınca settled olur, gitmediği kesinse satır silinir.
CREATE TABLE report_delivery_claims (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  subscription_id uuid NOT NULL,
  run_key text NOT NULL,
  recipient text NOT NULL,
  recipient_member_id uuid,
  subject text NOT NULL,
  period_from date NOT NULL,
  period_to date NOT NULL,
  settled boolean NOT NULL DEFAULT false,
  claimed_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT report_delivery_claims_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT report_delivery_claims_subscription_fkey FOREIGN KEY (account_id, subscription_id) REFERENCES report_subscriptions(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX report_delivery_claims_subscription_id_run_key_recipient_key ON report_delivery_claims(subscription_id, run_key, recipient);
CREATE INDEX report_delivery_claims_account_id_settled_claimed_at_idx ON report_delivery_claims(account_id, settled, claimed_at);
ALTER TABLE report_delivery_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_delivery_claims FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON report_delivery_claims
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Gönderilen dosyanın kaydı. İçerik yükleme klasöründedir
-- (UPLOAD_DIR/reports/<hesap>/<blob_id>.bin); aynı içeriği alan kişiler aynı dosyayı paylaşır.
CREATE TABLE report_delivery_files (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  delivery_id uuid NOT NULL,
  blob_id uuid NOT NULL,
  file_name text NOT NULL,
  mime text NOT NULL,
  size_bytes integer NOT NULL,
  needs jsonb NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamp(3) NOT NULL,
  CONSTRAINT report_delivery_files_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT report_delivery_files_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES report_deliveries(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX report_delivery_files_account_id_blob_id_idx ON report_delivery_files(account_id, blob_id);
CREATE INDEX report_delivery_files_delivery_id_idx ON report_delivery_files(delivery_id);
CREATE INDEX report_delivery_files_expires_at_idx ON report_delivery_files(expires_at);
ALTER TABLE report_delivery_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_delivery_files FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON report_delivery_files
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcının dolaştığı hesaplar: ek olarak yarıda kalmış gönderimi ve
-- süresi dolmuş gönderim dosyası olanlar.
CREATE OR REPLACE FUNCTION report_job_account_ids(at_time timestamp)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT f."account_id" FROM "report_files" f
      WHERE f."status" IN ('PENDING', 'RUNNING') OR f."expires_at" <= at_time
    UNION
    SELECT s."account_id" FROM "report_subscriptions" s
      WHERE s."active" AND (s."next_run_at" <= at_time OR s."run_claimed_at" <= at_time - interval '15 minutes')
    UNION
    SELECT d."account_id" FROM "report_delivery_files" d
      WHERE d."expires_at" <= at_time
  $$;
