-- Duyuru gönderme, düzenleme ve silme izinleri, bugün üçünü de yapabilen yani duyuru yönetenlere aynı
-- kapsamla yazılır; davranış değişmez. İşletme sonradan her birini ayrı verebilir ya da kaldırabilir.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE role_permissions, member_permission_overrides IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'İzin tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY;
INSERT INTO role_permissions (id, account_id, role_id, permission, scope)
SELECT gen_random_uuid(), account_id, role_id, p.permission, scope
FROM role_permissions, unnest(ARRAY['ANNOUNCEMENT_SEND','ANNOUNCEMENT_EDIT','ANNOUNCEMENT_DELETE']) AS p(permission)
WHERE role_permissions.permission = 'ANNOUNCEMENT_MANAGE'
ON CONFLICT (role_id, permission) DO NOTHING;
ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;

ALTER TABLE member_permission_overrides NO FORCE ROW LEVEL SECURITY;
INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, expires_at, note, created_by_id, created_by_name, created_at, updated_at)
SELECT gen_random_uuid(), account_id, membership_id, p.permission, effect, scope, expires_at, note, created_by_id, created_by_name, now(), now()
FROM member_permission_overrides, unnest(ARRAY['ANNOUNCEMENT_SEND','ANNOUNCEMENT_EDIT','ANNOUNCEMENT_DELETE']) AS p(permission)
WHERE member_permission_overrides.permission = 'ANNOUNCEMENT_MANAGE'
ON CONFLICT (membership_id, permission) DO NOTHING;
ALTER TABLE member_permission_overrides FORCE ROW LEVEL SECURITY;
