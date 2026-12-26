-- Rezervasyon defteri ve kara liste (docs/sozlesme/rezervasyon.md). Telefon şifreli ve özetiyle durur.
CREATE TABLE pos_reservations (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  status text NOT NULL CONSTRAINT pos_reservations_status_check CHECK (status IN ('REQUESTED','BOOKED','WAITING','SEATED','CANCELLED','NO_SHOW')),
  starts_at timestamp(3) NOT NULL,
  duration_min integer NOT NULL CONSTRAINT pos_reservations_duration_check CHECK (duration_min BETWEEN 15 AND 1440),
  party_size integer NOT NULL CONSTRAINT pos_reservations_party_check CHECK (party_size BETWEEN 1 AND 999),
  guest_name text NOT NULL,
  phone_hash text,
  phone_cipher text,
  note text,
  table_ids uuid[] NOT NULL DEFAULT '{}',
  -- Bekleyen misafire söylenen süre (dakika).
  quoted_minutes integer,
  reason text,
  ticket_id uuid,
  seated_at timestamp(3),
  version integer NOT NULL DEFAULT 1,
  created_by_name text NOT NULL,
  updated_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT now(),
  updated_at timestamp(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE
);
CREATE INDEX pos_reservations_branch_id_starts_at_idx ON pos_reservations(branch_id, starts_at);
CREATE INDEX pos_reservations_business_id_phone_hash_idx ON pos_reservations(business_id, phone_hash);

CREATE TABLE pos_blocked_guests (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  name text NOT NULL,
  phone_hash text NOT NULL,
  phone_cipher text NOT NULL,
  reason text NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX pos_blocked_guests_business_id_phone_hash_key ON pos_blocked_guests(business_id, phone_hash);

DO $$
DECLARE
  g record;
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_reservations', 'pos_blocked_guests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
    -- Uygulama rolünün yetkileri ayrı adımda verilir; salon görünümü rezervasyonları hemen okur.
    FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
      FROM pg_class c, aclexplode(c.relacl) a
      WHERE c.oid = 'pos_drawer_sessions'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
        AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
      GROUP BY a.grantee
    LOOP
      EXECUTE format('GRANT %s ON %I TO %s', g.privileges, t, g.role);
    END LOOP;
  END LOOP;
END $$;
