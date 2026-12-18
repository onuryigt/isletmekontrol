-- Only the published catalog description is projected into a tenant. The
-- files, test results, editor identities and audit reasons stay platform-only.
CREATE TABLE platform_product_rollouts (
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  product_key text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  active_revision integer,
  previous_revision integer,
  description text,
  previous_description text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  approved_action text GENERATED ALWAYS AS ('publish'::text) STORED,
  PRIMARY KEY (account_id, branch_id, product_key),
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (product_key, active_revision, approved_action)
    REFERENCES platform_product_snapshots(product_key, revision, action),
  FOREIGN KEY (product_key, previous_revision, approved_action)
    REFERENCES platform_product_snapshots(product_key, revision, action),
  CHECK ((active_revision IS NULL) = (description IS NULL)),
  CHECK ((previous_revision IS NULL) = (previous_description IS NULL)),
  CHECK (previous_revision IS NULL OR (active_revision IS NOT NULL AND previous_revision < active_revision)),
  CHECK (length(trim(description)) BETWEEN 1 AND 1200 AND length(trim(previous_description)) BETWEEN 1 AND 1200)
);

ALTER TABLE platform_product_rollouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_product_rollouts FORCE ROW LEVEL SECURITY;
CREATE POLICY rollout_read ON platform_product_rollouts FOR SELECT
  USING (account_id=app_current_account_id());
CREATE POLICY rollout_insert ON platform_product_rollouts FOR INSERT WITH CHECK (
  account_id=app_current_account_id() AND EXISTS (
    SELECT 1 FROM platform_admins a WHERE a.user_id=app_current_user_id()
      AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
  )
);
CREATE POLICY rollout_update ON platform_product_rollouts FOR UPDATE USING (
  account_id=app_current_account_id() AND EXISTS (
    SELECT 1 FROM platform_admins a WHERE a.user_id=app_current_user_id()
      AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
  )
);
