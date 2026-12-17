ALTER TYPE "PlatformRole" ADD VALUE 'OPERATIONS' BEFORE 'SUPPORT';
ALTER TABLE platform_admins ADD COLUMN session_version integer NOT NULL DEFAULT 0;

-- Betik ve panel aynı oturum iptali kuralına tabidir. Devre dışı bırakıp
-- yeniden açmak, daha önce alınmış bir jetonu tekrar etkinleştiremez.
CREATE FUNCTION platform_staff_invalidate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.session_version := OLD.session_version + 1;
  UPDATE platform_view_sessions SET ended_at = now()
    WHERE admin_user_id = OLD.user_id AND ended_at IS NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION platform_staff_invalidate() FROM PUBLIC;
CREATE TRIGGER platform_staff_revoke BEFORE UPDATE ON platform_admins FOR EACH ROW
WHEN (OLD.role IS DISTINCT FROM NEW.role OR OLD.disabled_at IS DISTINCT FROM NEW.disabled_at
   OR OLD.session_version IS DISTINCT FROM NEW.session_version
   OR (OLD.totp_enabled_at IS NOT NULL AND NEW.totp_enabled_at IS NULL))
EXECUTE FUNCTION platform_staff_invalidate();

CREATE FUNCTION platform_staff_list()
RETURNS TABLE ("userId" uuid, email text, role text, disabled boolean, "twoFactorEnabled" boolean, "lastSessionAt" timestamp)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT a.user_id, u.email, a.role::text, a.disabled_at IS NOT NULL, a.totp_enabled_at IS NOT NULL, a.last_session_at
  FROM platform_admins a JOIN users u ON u.id = a.user_id
  WHERE EXISTS (SELECT 1 FROM platform_admins me WHERE me.user_id = app_current_user_id()
    AND me.disabled_at IS NULL AND me.totp_enabled_at IS NOT NULL AND me.role = 'ADMIN')
  ORDER BY a.created_at, a.user_id
$$;

-- E-posta verilirse sadece yeni kayıt, kimlik verilirse sadece mevcut
-- personel güncellenir. ADMIN rolüne hiçbir yönde geçiş yoktur.
CREATE FUNCTION platform_staff_save(mail text, target uuid, new_role text, disabled boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE result uuid;
BEGIN
  PERFORM 1 FROM platform_admins WHERE user_id = app_current_user_id()
    AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL AND role = 'ADMIN' FOR SHARE;
  IF NOT FOUND OR (new_role IS NOT NULL AND new_role NOT IN ('SUPPORT', 'OPERATIONS')) THEN
    RAISE EXCEPTION 'platform_role_denied' USING ERRCODE = '42501';
  END IF;
  IF target IS NULL THEN
    IF new_role IS NULL THEN RETURN NULL; END IF;
    SELECT id INTO result FROM users WHERE email = mail AND email_verified_at IS NOT NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    INSERT INTO platform_admins (id, user_id, role, updated_at)
    VALUES (gen_random_uuid(), result, new_role::"PlatformRole", now())
    ON CONFLICT (user_id) DO NOTHING;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSE
    UPDATE platform_admins SET
      role = coalesce(new_role::"PlatformRole", role),
      disabled_at = CASE WHEN disabled THEN now() WHEN NOT disabled THEN NULL ELSE disabled_at END,
      session_version = session_version + 1, updated_at = now()
    WHERE user_id = target AND role <> 'ADMIN' AND user_id <> app_current_user_id()
    RETURNING user_id INTO result;
  END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION platform_staff_list(), platform_staff_save(text, uuid, text, boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION platform_view_session_check(session_id uuid)
RETURNS TABLE (admin_user_id uuid, account_id uuid, viewed_user_id uuid, expires_at TIMESTAMP(3), ended_at TIMESTAMP(3), admin_ok boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.admin_user_id, s.account_id, s.viewed_user_id, s.expires_at, s.ended_at,
    EXISTS (SELECT 1 FROM platform_admins a WHERE a.user_id = s.admin_user_id AND a.disabled_at IS NULL
      AND a.totp_enabled_at IS NOT NULL AND a.role IN ('ADMIN','SUPPORT'))
  FROM platform_view_sessions s WHERE s.id = session_id
$$;
