-- Only non-secret operating limits and public display strings live here.
CREATE TABLE platform_operating_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  app_name text CHECK (length(app_name) BETWEEN 2 AND 60 AND app_name !~ '[[:cntrl:]<>:]'),
  issuer text CHECK (length(issuer) BETWEEN 2 AND 60 AND issuer !~ '[[:cntrl:]<>:]'),
  session_minutes integer CHECK (session_minutes BETWEEN 5 AND 720),
  api_per_minute integer CHECK (api_per_minute BETWEEN 1 AND 10000),
  support_file_mb integer CHECK (support_file_mb BETWEEN 1 AND 10),
  slide_video_mb integer CHECK (slide_video_mb BETWEEN 1 AND 25),
  updated_at timestamptz,
  CHECK (revision = 0 OR num_nonnulls(app_name,issuer,session_minutes,api_per_minute,support_file_mb,slide_video_mb,updated_at)=7)
);
INSERT INTO platform_operating_settings DEFAULT VALUES;
ALTER TABLE platform_operating_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_operating_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY operating_read ON platform_operating_settings FOR SELECT USING (true);
CREATE POLICY operating_admin ON platform_operating_settings FOR UPDATE USING (
  app_current_account_id() IS NULL AND EXISTS (
    SELECT 1 FROM platform_admins a WHERE a.user_id=app_current_user_id()
      AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
  )
);
