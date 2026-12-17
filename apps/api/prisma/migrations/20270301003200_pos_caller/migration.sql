CREATE TABLE pos_caller_devices (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    name text,
    code_hash text UNIQUE,
    expires_at timestamp(3),
    token_hash text UNIQUE,
    paired_at timestamp(3),
    last_seen_at timestamp(3),
    revoked_at timestamp(3),
    FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CHECK ((code_hash IS NOT NULL)::int + (token_hash IS NOT NULL)::int + (revoked_at IS NOT NULL)::int = 1)
);
CREATE INDEX pos_caller_devices_account_id_branch_id_idx ON pos_caller_devices(account_id, branch_id);
ALTER TABLE pos_caller_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_caller_devices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_caller_devices
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Device requests have no tenant context yet. Re-check the credential inside the tenant transaction.
CREATE FUNCTION pos_caller_resolve(digest text, pairing boolean)
  RETURNS TABLE (id uuid, account_id uuid, branch_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
  $$
    SELECT d.id, d.account_id, d.branch_id FROM public.pos_caller_devices d
    WHERE d.revoked_at IS NULL AND (
      (pairing AND d.code_hash = digest AND d.expires_at > (now() AT TIME ZONE 'UTC'))
      OR (NOT pairing AND d.token_hash = digest)
    )
  $$;
REVOKE ALL ON FUNCTION pos_caller_resolve(text, boolean) FROM PUBLIC;
