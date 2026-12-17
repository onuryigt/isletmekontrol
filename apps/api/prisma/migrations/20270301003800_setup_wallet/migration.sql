-- Reservation metadata only. Prompts, images, vendor payloads and keys are never stored.
-- Keep terminal rows as request tombstones, including failures and timeouts.
CREATE TABLE ai_setup_holds (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  model varchar(120) NOT NULL,
  feature text NOT NULL CHECK(feature IN ('guide','extract','style')),
  credits integer NOT NULL CHECK (credits > 0),
  period text NOT NULL,
  state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','charged','released')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '10 minutes',
  finished_at timestamptz,
  PRIMARY KEY (account_id, request_id)
);
CREATE INDEX ai_setup_active ON ai_setup_holds(account_id, expires_at, period, membership_id)
  WHERE state='reserved';
ALTER TABLE ai_setup_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_setup_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_setup_holds
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
