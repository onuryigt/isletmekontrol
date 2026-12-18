-- Product workspaces belong to the vendor. A snapshot is an immutable directory
-- of plain text files, backed up and restored atomically with the application.
-- Publishing never overwrites a draft and restoring always adds a new draft.
CREATE TABLE platform_product_snapshots (
  product_key text NOT NULL CHECK (product_key ~ '^[A-Z][A-Z0-9_]{0,79}$'),
  revision integer NOT NULL CHECK (revision >= 0),
  action text NOT NULL CHECK (action IN ('save','restore','publish')),
  source_revision integer,
  files jsonb NOT NULL CHECK (
    jsonb_typeof(files) = 'array' AND jsonb_array_length(files) BETWEEN 1 AND 16
    AND octet_length(files::text) <= 524288
  ),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  actor_id uuid NOT NULL DEFAULT app_current_user_id(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (product_key,revision,action),
  CHECK (revision > 0 OR action = 'publish'),
  CHECK ((action = 'restore') = (source_revision IS NOT NULL)),
  CHECK (source_revision >= 0 AND source_revision < revision)
);
CREATE UNIQUE INDEX product_one_draft ON platform_product_snapshots(product_key, revision)
  WHERE action <> 'publish';
CREATE INDEX product_last_publish ON platform_product_snapshots(product_key, revision DESC)
  WHERE action = 'publish';

-- Runs can precede the first save (catalog defaults at revision zero).
CREATE TABLE platform_product_runs (
  product_key text NOT NULL CHECK (product_key ~ '^[A-Z][A-Z0-9_]{0,79}$'),
  run_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  revision integer NOT NULL CHECK (revision >= 0),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  tariff_revision integer NOT NULL CHECK (tariff_revision >= 0),
  app_release text NOT NULL,
  report jsonb NOT NULL CHECK (
    jsonb_typeof(report) = 'object' AND report ? 'ok' AND jsonb_typeof(report->'ok') = 'boolean'
    AND octet_length(report::text) <= 524288
  ),
  actor_id uuid NOT NULL DEFAULT app_current_user_id(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX product_last_run ON platform_product_runs(product_key, run_id DESC);

-- No tenant reads, no service role bypass and no UPDATE or DELETE policy.
ALTER TABLE platform_product_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_product_snapshots FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_product_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_product_runs FORCE ROW LEVEL SECURITY;

CREATE POLICY snapshots_read ON platform_product_snapshots FOR SELECT USING (
  app_current_account_id() IS NULL AND EXISTS (
    SELECT 1 FROM platform_admins a WHERE a.user_id=app_current_user_id()
      AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
  )
);
CREATE POLICY snapshots_append ON platform_product_snapshots FOR INSERT WITH CHECK (
  app_current_account_id() IS NULL AND actor_id=app_current_user_id() AND EXISTS (
    SELECT 1 FROM platform_admins a WHERE a.user_id=app_current_user_id()
      AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
  )
);
CREATE POLICY runs_read ON platform_product_runs FOR SELECT USING (
  app_current_account_id() IS NULL AND EXISTS (
    SELECT 1 FROM platform_admins a WHERE a.user_id=app_current_user_id()
      AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
  )
);
CREATE POLICY runs_append ON platform_product_runs FOR INSERT WITH CHECK (
  app_current_account_id() IS NULL AND actor_id=app_current_user_id() AND EXISTS (
    SELECT 1 FROM platform_admins a WHERE a.user_id=app_current_user_id()
      AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
  )
);
