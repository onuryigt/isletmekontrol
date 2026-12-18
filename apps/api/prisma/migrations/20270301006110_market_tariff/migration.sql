-- Only public pricing and availability are stored here. Personnel and the
-- reason for publishing a tariff belong exclusively in platform_audit_logs.
CREATE TABLE platform_market_tariff (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  pricing jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(pricing) = 'object'),
  closed text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz
);
INSERT INTO platform_market_tariff DEFAULT VALUES;
ALTER TABLE platform_market_tariff ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_market_tariff FORCE ROW LEVEL SECURITY;
CREATE POLICY market_read ON platform_market_tariff FOR SELECT USING (true);
CREATE POLICY market_publish ON platform_market_tariff FOR UPDATE USING (
  app_current_account_id() IS NULL AND EXISTS (
    SELECT 1 FROM platform_admins a WHERE a.user_id=app_current_user_id()
      AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
  )
);
