-- Single-branch read keys cannot be interpreted as legacy data/API keys.
CREATE TABLE open_api_keys (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  prefix text NOT NULL CHECK (prefix ~ '^iko_[A-Za-z0-9_-]{8}$'),
  digest text NOT NULL UNIQUE CHECK (digest ~ '^[a-f0-9]{64}$'),
  scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 2 AND
    scopes <@ ARRAY['sales:read','products:read']::text[] AND array_position(scopes,NULL) IS NULL),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + interval '8760 hours'),
  revoked_at timestamptz,
  FOREIGN KEY(account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY(account_id,membership_id) REFERENCES memberships(account_id,id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX open_api_keys_branch ON open_api_keys(account_id,branch_id,created_at DESC);
ALTER TABLE open_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE open_api_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON open_api_keys USING (account_id=app_current_account_id())
  WITH CHECK(account_id=app_current_account_id());

-- Locate one active credential before setting tenant context. The endpoint also
-- validates it under RLS and checks the issuer's current permissions on each use.
CREATE FUNCTION open_api_resolve(key_digest text)
  RETURNS TABLE (id uuid, account_id uuid, user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
  $$
    SELECT k.id, k.account_id, m.user_id FROM public.open_api_keys k
    JOIN public.memberships m ON m.account_id=k.account_id AND m.id=k.membership_id
    WHERE k.digest=key_digest AND k.revoked_at IS NULL AND k.expires_at>now() AND m.status='ACTIVE'
  $$;
REVOKE ALL ON FUNCTION open_api_resolve(text) FROM PUBLIC;
