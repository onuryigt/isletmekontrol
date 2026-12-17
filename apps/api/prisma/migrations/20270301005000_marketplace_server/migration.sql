CREATE TABLE pos_marketplace_receipts (
  account_id uuid NOT NULL, branch_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('GETIR','TRENDYOL','YEMEKSEPETI','MIGROS')),
  remote_branch text NOT NULL, external_id text NOT NULL,
  fingerprint text NOT NULL CHECK (length(fingerprint)=64),
  total int NOT NULL CHECK (total>=0),
  conflict boolean NOT NULL DEFAULT false,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (account_id,branch_id,platform,remote_branch,external_id),
  FOREIGN KEY (account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE
);
CREATE TABLE pos_marketplace_runs (
  account_id uuid NOT NULL, branch_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('GETIR','TRENDYOL','YEMEKSEPETI','MIGROS')),
  remote_branch text NOT NULL, lease uuid, due_at timestamptz NOT NULL,
  last_ok timestamptz, failed boolean NOT NULL DEFAULT false,
  PRIMARY KEY (account_id,branch_id,platform),
  FOREIGN KEY (account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE
);
ALTER TABLE pos_marketplace_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_marketplace_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_marketplace_receipts
  USING (account_id=app_current_account_id()) WITH CHECK (account_id=app_current_account_id());
ALTER TABLE pos_marketplace_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_marketplace_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_marketplace_runs
  USING (account_id=app_current_account_id()) WITH CHECK (account_id=app_current_account_id());

-- Discovery returns routing identifiers only. Claims and reads run under tenant RLS.
CREATE INDEX pos_marketplace_opt_in ON pos_delivery_settings(account_id,branch_id)
 WHERE settings @? '$.platforms.* ? (@.serverWatch == true)';
CREATE FUNCTION pos_marketplace_due() RETURNS TABLE(account_id uuid,branch_id uuid,platform text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT s.account_id,s.branch_id,p.key
 FROM pos_delivery_settings s
 CROSS JOIN LATERAL jsonb_each(s.settings->'platforms') p
 LEFT JOIN pos_marketplace_runs r ON (r.account_id,r.branch_id,r.platform)=(s.account_id,s.branch_id,p.key)
 WHERE s.settings @? '$.platforms.* ? (@.serverWatch == true)'
   AND p.key IN ('GETIR','TRENDYOL','YEMEKSEPETI','MIGROS')
   AND p.value @> '{"driver":"bridge","enabled":true,"serverWatch":true}'
   AND (r.due_at IS NULL OR r.due_at<=now())
 ORDER BY r.due_at NULLS FIRST,s.branch_id,p.key LIMIT 100
$$;
REVOKE ALL ON FUNCTION pos_marketplace_due() FROM PUBLIC;
