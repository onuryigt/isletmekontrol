-- Installation-wide owner. No implicit first login, account transfer, or fallback
-- when the pinned admin is disabled. The application role only has SELECT.
CREATE TABLE platform_hq_owner (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
    owner_email text NOT NULL,
    activated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE platform_hq_owner ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_hq_owner FORCE ROW LEVEL SECURITY;
CREATE POLICY maintain_hq_binding ON platform_hq_owner FOR ALL TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE POLICY read_hq_binding ON platform_hq_owner FOR SELECT USING (
  EXISTS (SELECT 1 FROM platform_admins WHERE user_id = app_current_user_id() AND disabled_at IS NULL)
);
