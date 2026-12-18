CREATE TABLE platform_support_mail (
  id int PRIMARY KEY CHECK (id = 1),
  revision int NOT NULL DEFAULT 0 CHECK (revision >= 0),
  sealed text,
  CHECK ((revision = 0) = (sealed IS NULL))
);
INSERT INTO platform_support_mail(id) VALUES (1);
ALTER TABLE platform_support_mail ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_support_mail FORCE ROW LEVEL SECURITY;

-- Uygulama posta gönderirken veya gelen iletiyi işlerken yalnızca hizmet
-- bağlamında okur. Hesapların ve destek görevlilerinin erişimi yoktur.
CREATE POLICY support_mail_read ON platform_support_mail FOR SELECT USING (
  app_current_account_id() IS NULL AND (app_current_user_id() IS NULL OR EXISTS (
    SELECT 1 FROM platform_admins WHERE user_id = app_current_user_id()
      AND role = 'ADMIN' AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL
  ))
);
CREATE POLICY support_mail_write ON platform_support_mail FOR UPDATE USING (
  app_current_account_id() IS NULL AND EXISTS (
    SELECT 1 FROM platform_admins WHERE user_id = app_current_user_id()
      AND role = 'ADMIN' AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL
  )
);
