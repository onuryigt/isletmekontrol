-- The paired terminal keeps just its latest status, under existing account RLS.
ALTER TABLE pos_terminals
  ADD COLUMN release_version varchar(40),
  ADD COLUMN release_health text CHECK (release_health IN ('ok','error')),
  ADD COLUMN release_seen_at timestamp(3);

CREATE TABLE platform_pos_rollout (
  id integer PRIMARY KEY CHECK (id = 1),
  revision integer NOT NULL DEFAULT 0,
  stage text NOT NULL DEFAULT 'paused' CHECK (stage IN ('paused','pilot','10','100')),
  pilot_account_ids uuid[] NOT NULL CHECK (cardinality(pilot_account_ids) <= 100),
  target_version varchar(40) NOT NULL,
  setup_hints boolean NOT NULL DEFAULT false,
  queue_status boolean NOT NULL DEFAULT false,
  release_banner boolean NOT NULL DEFAULT false,
  updated_at timestamp(3)
);
INSERT INTO platform_pos_rollout(id,pilot_account_ids,target_version) VALUES(1,'{}','pilot-1');
ALTER TABLE platform_pos_rollout ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_pos_rollout FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_read ON platform_pos_rollout FOR SELECT USING (platform_is_admin());
CREATE POLICY platform_admin_edit ON platform_pos_rollout FOR UPDATE
  USING (EXISTS (SELECT 1 FROM platform_admins
    WHERE user_id=app_current_user_id() AND role='ADMIN' AND totp_enabled_at IS NOT NULL AND disabled_at IS NULL));

-- Only expose the current tenant's pilot membership. No cross-account ID lists.
CREATE FUNCTION pos_rollout_for_account() RETURNS TABLE (
  revision integer, stage text, pilot boolean, target_version varchar,
  setup_hints boolean, queue_status boolean, release_banner boolean
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT r.revision,r.stage,app_current_account_id() = ANY(r.pilot_account_ids),
    r.target_version,r.setup_hints,r.queue_status,r.release_banner
  FROM public.platform_pos_rollout r WHERE app_current_account_id() IS NOT NULL
$$;

CREATE FUNCTION platform_pos_reports() RETURNS TABLE (
  terminal_id uuid, account_id uuid, branch_id uuid, version varchar, health text, seen_at timestamp
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.platform_require_admin();
  RETURN QUERY
    SELECT t.id,t.account_id,t.branch_id,t.release_version,t.release_health,t.release_seen_at
    FROM public.pos_terminals t
    WHERE t.revoked_at IS NULL AND t.paired_at IS NOT NULL AND t.release_seen_at IS NOT NULL;
END
$$;

CREATE FUNCTION platform_pos_pilots_valid(ids uuid[]) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.platform_require_admin();
  RETURN (SELECT count(*) FROM public.accounts a WHERE a.id = ANY(ids)) = cardinality(ids);
END
$$;

REVOKE ALL ON FUNCTION pos_rollout_for_account(), platform_pos_reports(), platform_pos_pilots_valid(uuid[]) FROM PUBLIC;
