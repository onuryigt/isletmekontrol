CREATE TABLE pos_channel_labs (
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('YEMEKSEPETI','GETIR','MIGROS','TRENDYOL')),
  revision integer NOT NULL CHECK (revision > 0),
  checks jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checks)='array'),
  local_at timestamptz,
  stage text NOT NULL DEFAULT 'pending' CHECK (stage IN ('pending','passed','failed')),
  stage_at timestamptz,
  PRIMARY KEY (account_id,branch_id,platform),
  FOREIGN KEY (account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE,
  CHECK ((local_at IS NULL) = (checks = '[]'::jsonb)),
  CHECK ((stage = 'pending') = (stage_at IS NULL)),
  CHECK (stage = 'pending' OR local_at IS NOT NULL)
);
ALTER TABLE pos_channel_labs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_channel_labs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_channel_labs USING (account_id=app_current_account_id())
  WITH CHECK (account_id=app_current_account_id());
