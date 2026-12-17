-- A branch-scoped legacy secret must not silently become a global subscription credential.
ALTER TABLE platform_ai_settings DROP CONSTRAINT platform_ai_settings_check;
UPDATE platform_ai_settings SET enabled=false;
ALTER TABLE platform_ai_settings DROP COLUMN branches,
  ADD COLUMN revision integer NOT NULL DEFAULT 0,
  ADD COLUMN offers jsonb NOT NULL DEFAULT '[]',
  ADD CHECK(NOT enabled OR sealed IS NOT NULL);
DROP FUNCTION platform_ai_branches();
DROP FUNCTION onboarding_ai_config(uuid);
CREATE FUNCTION onboarding_ai_config(target uuid) RETURNS TABLE(managed boolean,sealed text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT s.managed, CASE WHEN s.enabled THEN s.sealed END
 FROM platform_ai_settings s WHERE EXISTS(SELECT 1 FROM branches b WHERE b.id=target
 AND b.account_id=app_current_account_id() AND b.archived_at IS NULL)
$$;
CREATE FUNCTION onboarding_ai_prices() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT offers FROM platform_ai_settings WHERE app_current_account_id() IS NOT NULL
$$;
REVOKE ALL ON FUNCTION onboarding_ai_config(uuid),onboarding_ai_prices() FROM PUBLIC;
CREATE INDEX ai_setup_usage_period ON ai_setup_holds(account_id,period,feature,model) WHERE state='charged';
