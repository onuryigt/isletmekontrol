-- Her hesapta yalnızca son kod geçerli. Kullanıldığında özet de silinir.
CREATE TABLE support_access_codes (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  id uuid NOT NULL UNIQUE,
  issuer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  digest text NOT NULL UNIQUE,
  minutes integer NOT NULL CHECK (minutes IN (15,30,60)),
  expires_at timestamp(3) NOT NULL
);
ALTER TABLE support_access_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_access_codes FORCE ROW LEVEL SECURITY;

CREATE FUNCTION support_access_owner() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m JOIN roles r ON r.id = m.role_id AND r.account_id = m.account_id
    WHERE m.account_id = app_current_account_id() AND m.user_id = app_current_user_id()
      AND m.status = 'ACTIVE' AND r.is_owner
  )
$$;
CREATE POLICY owner_access ON support_access_codes FOR ALL
  USING (account_id = app_current_account_id() AND support_access_owner())
  WITH CHECK (account_id = app_current_account_id() AND support_access_owner() AND issuer_id = app_current_user_id());

-- Yetkili personel yalnızca elindeki kodun hesabını bulur ve o hesapta kodu tüketir.
CREATE FUNCTION support_access_resolve(code_hash text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT account_id FROM support_access_codes WHERE digest = code_hash AND expires_at > now()
    AND EXISTS (SELECT 1 FROM platform_admins WHERE user_id = app_current_user_id()
      AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL AND role IN ('ADMIN','SUPPORT'))
$$;
CREATE FUNCTION support_access_consume(code_hash text)
RETURNS TABLE (id uuid, minutes integer, issuer_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM support_access_codes c WHERE c.account_id = app_current_account_id()
    AND c.digest = code_hash AND c.expires_at > clock_timestamp()
    AND EXISTS (SELECT 1 FROM platform_admins WHERE user_id = app_current_user_id()
      AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL AND role IN ('ADMIN','SUPPORT'))
  RETURNING c.id, c.minutes, c.issuer_id
$$;

-- Sahip sadece kendi hesabına bağlı açık oturumları görür ve sonlandırır.
CREATE FUNCTION support_access_sessions(stop_all boolean)
RETURNS TABLE (id uuid, "startedAt" timestamp, "expiresAt" timestamp, reason text, "staffName" text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT support_access_owner() THEN RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501'; END IF;
  IF stop_all THEN
    RETURN QUERY UPDATE platform_view_sessions s SET ended_at = now()
      WHERE s.account_id = app_current_account_id() AND s.ended_at IS NULL AND s.expires_at > now()
      RETURNING s.id, s.started_at, s.expires_at, s.reason, NULL::text;
  ELSE
    RETURN QUERY SELECT s.id, s.started_at, s.expires_at, s.reason, coalesce(u.full_name, 'Destek ekibi')
      FROM platform_view_sessions s LEFT JOIN users u ON u.id = s.admin_user_id
      WHERE s.account_id = app_current_account_id() AND s.ended_at IS NULL AND s.expires_at > now()
      ORDER BY s.started_at DESC;
  END IF;
END $$;
REVOKE ALL ON FUNCTION support_access_owner(), support_access_resolve(text), support_access_consume(text), support_access_sessions(boolean) FROM PUBLIC;

-- Yetkinin kaynağı her istekte hâlâ hesabın aktif sahibi olmalı.
CREATE OR REPLACE FUNCTION platform_view_session_check(session_id uuid)
RETURNS TABLE (admin_user_id uuid, account_id uuid, viewed_user_id uuid, expires_at TIMESTAMP(3), ended_at TIMESTAMP(3), admin_ok boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.admin_user_id, s.account_id, s.viewed_user_id, s.expires_at, s.ended_at,
    EXISTS (SELECT 1 FROM platform_admins a WHERE a.user_id = s.admin_user_id AND a.disabled_at IS NULL
      AND a.totp_enabled_at IS NOT NULL AND a.role IN ('ADMIN','SUPPORT'))
    AND EXISTS (SELECT 1 FROM memberships m JOIN roles r ON r.id = m.role_id AND r.account_id = m.account_id
      JOIN accounts acc ON acc.id = m.account_id WHERE m.user_id = s.viewed_user_id AND m.account_id = s.account_id
      AND m.status = 'ACTIVE' AND r.is_owner AND acc.status <> 'SUSPENDED')
  FROM platform_view_sessions s WHERE s.id = session_id
$$;
