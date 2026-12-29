-- Hesap sahibi destek iznini tek işletmeyle sınırlayabilir. Boş: bütün hesap (bugünkü davranış).
-- Yabancı anahtar yok: işletme silinse de kimlik boşalmaz, sınır hiçbir durumda genişlemez.
-- Kod kullanılırken işletmenin bu hesapta ve açık olduğu ayrıca denetlenir.
ALTER TABLE support_access_codes ADD COLUMN business_id uuid;
ALTER TABLE platform_view_sessions ADD COLUMN business_id uuid;

-- Sınırı bilmeyen eski sürüm sınırlı kodu tüketemez ve sınırlı oturumu açamaz.
CREATE OR REPLACE FUNCTION support_access_consume(code_hash text)
RETURNS TABLE (id uuid, minutes integer, issuer_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM support_access_codes c WHERE c.account_id = app_current_account_id()
    AND c.digest = code_hash AND c.expires_at > clock_timestamp() AND c.business_id IS NULL
    AND EXISTS (SELECT 1 FROM platform_admins WHERE user_id = app_current_user_id()
      AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL AND role IN ('ADMIN','SUPPORT'))
  RETURNING c.id, c.minutes, c.issuer_id
$$;
CREATE FUNCTION support_access_consume_scoped(code_hash text)
RETURNS TABLE (id uuid, minutes integer, issuer_id uuid, business_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM support_access_codes c WHERE c.account_id = app_current_account_id()
    AND c.digest = code_hash AND c.expires_at > clock_timestamp()
    AND EXISTS (SELECT 1 FROM platform_admins WHERE user_id = app_current_user_id()
      AND disabled_at IS NULL AND totp_enabled_at IS NOT NULL AND role IN ('ADMIN','SUPPORT'))
  RETURNING c.id, c.minutes, c.issuer_id, c.business_id
$$;

CREATE FUNCTION platform_view_session_check_scoped(session_id uuid)
RETURNS TABLE (admin_user_id uuid, account_id uuid, viewed_user_id uuid, expires_at TIMESTAMP(3), ended_at TIMESTAMP(3), admin_ok boolean, business_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.admin_user_id, s.account_id, s.viewed_user_id, s.expires_at, s.ended_at,
    EXISTS (SELECT 1 FROM platform_admins a WHERE a.user_id = s.admin_user_id AND a.disabled_at IS NULL
      AND a.totp_enabled_at IS NOT NULL AND a.role IN ('ADMIN','SUPPORT'))
    AND EXISTS (SELECT 1 FROM memberships m JOIN roles r ON r.id = m.role_id AND r.account_id = m.account_id
      JOIN accounts acc ON acc.id = m.account_id WHERE m.user_id = s.viewed_user_id AND m.account_id = s.account_id
      AND m.status = 'ACTIVE' AND r.is_owner AND acc.status <> 'SUSPENDED'),
    s.business_id
  FROM platform_view_sessions s WHERE s.id = session_id
$$;
CREATE OR REPLACE FUNCTION platform_view_session_check(session_id uuid)
RETURNS TABLE (admin_user_id uuid, account_id uuid, viewed_user_id uuid, expires_at TIMESTAMP(3), ended_at TIMESTAMP(3), admin_ok boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.admin_user_id, c.account_id, c.viewed_user_id, c.expires_at, c.ended_at, c.admin_ok AND c.business_id IS NULL
  FROM platform_view_session_check_scoped(session_id) c
$$;

-- Sahip, açık oturumların hangi işletmeyle sınırlı olduğunu görür.
CREATE FUNCTION support_access_session_scopes()
RETURNS TABLE (id uuid, "businessId" uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT support_access_owner() THEN RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT s.id, s.business_id FROM platform_view_sessions s
    WHERE s.account_id = app_current_account_id() AND s.ended_at IS NULL AND s.expires_at > now() AND s.business_id IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION support_access_consume_scoped(text), platform_view_session_check_scoped(uuid), support_access_session_scopes() FROM PUBLIC;
