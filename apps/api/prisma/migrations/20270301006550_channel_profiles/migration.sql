-- A profile is an immutable encrypted copy. Changing the live configuration or
-- deleting a saved profile never modifies another copy.
CREATE TABLE platform_channel_profiles (
  id uuid PRIMARY KEY,
  kind text NOT NULL REFERENCES platform_channels(kind),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 60),
  sealed text NOT NULL CHECK (length(sealed) BETWEEN 40 AND 32768),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id uuid NOT NULL DEFAULT app_current_user_id()
);
CREATE UNIQUE INDEX platform_channel_profile_name ON platform_channel_profiles(kind, lower(name));
ALTER TABLE platform_channel_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_channel_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY channel_profiles_access ON platform_channel_profiles USING (
  app_current_account_id() IS NULL AND EXISTS (
    SELECT 1 FROM platform_admins WHERE user_id=app_current_user_id()
      AND role='ADMIN' AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL
  )
) WITH CHECK (
  app_current_account_id() IS NULL AND actor_id=app_current_user_id() AND EXISTS (
    SELECT 1 FROM platform_admins WHERE user_id=app_current_user_id()
      AND role='ADMIN' AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL
  )
);
