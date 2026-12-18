CREATE TABLE platform_channels (
  kind text PRIMARY KEY CHECK (kind IN ('mail','sms')),
  revision int NOT NULL DEFAULT 0 CHECK (revision >= 0),
  sealed text,
  CHECK ((revision=0) = (sealed IS NULL))
);
INSERT INTO platform_channels(kind) VALUES ('mail'),('sms');
ALTER TABLE platform_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_channels FORCE ROW LEVEL SECURITY;
-- Only the service background job (no tenant/user context) and verified admins read ciphertext.
CREATE POLICY channel_read ON platform_channels FOR SELECT USING (
  app_current_account_id() IS NULL AND (app_current_user_id() IS NULL OR EXISTS (
    SELECT 1 FROM platform_admins WHERE user_id=app_current_user_id()
      AND role='ADMIN' AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL
  ))
);
CREATE POLICY channel_write ON platform_channels FOR UPDATE USING (
  app_current_account_id() IS NULL AND EXISTS (
    SELECT 1 FROM platform_admins WHERE user_id=app_current_user_id()
      AND role='ADMIN' AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL
  )
);
CREATE INDEX platform_audit_actor_time ON platform_audit_logs(actor_user_id,created_at,id);
CREATE INDEX platform_audit_action_time ON platform_audit_logs(action,created_at,id);
