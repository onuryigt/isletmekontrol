-- Only anonymous pricing combinations, never account identifiers. Single-branch
-- pricing has its own tier; from 2 branches onwards all increments are positive.
CREATE FUNCTION market_renewal_shapes()
RETURNS TABLE(branches int, period text, modules text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_current_account_id() IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM public.platform_admins a WHERE a.user_id=public.app_current_user_id()
      AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'platform_admin_required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  WITH active AS (
    SELECT b.account_id, count(*)::int AS n FROM public.branches b
    WHERE b.archived_at IS NULL GROUP BY b.account_id
  ), due(n, cycle, items) AS (
    SELECT greatest(coalesce(s.next_branch_limit,s.branch_limit), active.n, 1),
           coalesce(s.next_period,s.period)::text,
           CASE WHEN s.next_modules_set THEN s.next_modules ELSE s.modules END
    FROM public.subscriptions s JOIN public.accounts a ON a.id=s.account_id
    LEFT JOIN active ON active.account_id=s.account_id
    WHERE NOT s.cancel_at_period_end AND a.status='ACTIVE'
      AND (a.access_ends_at IS NULL OR a.access_ends_at > now())
    UNION ALL
    SELECT p.branch_count,p.period::text,p.modules FROM public.payments p
    WHERE p.status='PENDING' AND p.kind IN ('NEW','UPGRADE','RENEWAL')
  )
  SELECT max(d.n), d.cycle, d.items FROM due d GROUP BY d.cycle,d.items,d.n=1;
END $$;
REVOKE ALL ON FUNCTION market_renewal_shapes() FROM PUBLIC;
