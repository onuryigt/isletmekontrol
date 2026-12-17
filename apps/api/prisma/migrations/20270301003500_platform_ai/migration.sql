CREATE TABLE platform_ai_settings (
 id int PRIMARY KEY CHECK(id=1),
 managed boolean NOT NULL DEFAULT false,
 enabled boolean NOT NULL DEFAULT false,
 sealed text,
 hint text,
 branches uuid[] NOT NULL DEFAULT '{}',
 CHECK (NOT enabled OR (sealed IS NOT NULL AND cardinality(branches)>0))
);
INSERT INTO platform_ai_settings(id) VALUES (1);
ALTER TABLE platform_ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_ai_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_settings ON platform_ai_settings USING (EXISTS (
 SELECT 1 FROM platform_admins WHERE user_id=app_current_user_id()
 AND role='ADMIN' AND totp_enabled_at IS NOT NULL AND disabled_at IS NULL
));

CREATE FUNCTION platform_ai_branches() RETURNS TABLE(id uuid,name text,"businessName" text,"accountName" text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM platform_admins WHERE user_id=app_current_user_id()
 AND role='ADMIN' AND totp_enabled_at IS NOT NULL AND disabled_at IS NULL) THEN
 RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501';
 END IF;
 RETURN QUERY SELECT b.id,b.name::text,x.name::text,a.name::text FROM branches b
 JOIN businesses x ON x.id=b.business_id AND x.account_id=b.account_id JOIN accounts a ON a.id=b.account_id
 WHERE b.archived_at IS NULL AND x.archived_at IS NULL ORDER BY a.name,x.name,b.name;
END $$;

-- Called inside a branch-authorized tenant transaction. No other branch IDs or hints returned.
CREATE FUNCTION onboarding_ai_config(target uuid) RETURNS TABLE(managed boolean,sealed text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT s.managed, CASE WHEN s.enabled AND target=ANY(s.branches) THEN s.sealed END
 FROM platform_ai_settings s WHERE EXISTS(SELECT 1 FROM branches b WHERE b.id=target
 AND b.account_id=app_current_account_id() AND b.archived_at IS NULL)
$$;
REVOKE ALL ON FUNCTION platform_ai_branches(), onboarding_ai_config(uuid) FROM PUBLIC;
