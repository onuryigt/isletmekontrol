ALTER TABLE public.pos_terminals ADD COLUMN release_applied_revision integer
  CHECK (release_applied_revision >= 0);

CREATE FUNCTION public.platform_pos_readiness(expected_revision integer)
RETURNS TABLE (account_id uuid, applied boolean, errors integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.platform_require_admin();
  RETURN QUERY
    SELECT t.account_id,
      bool_or(t.release_health = 'ok' AND t.release_applied_revision = expected_revision),
      count(*) FILTER (WHERE t.release_health = 'error')::integer
    FROM public.pos_terminals t
    WHERE t.revoked_at IS NULL AND t.paired_at IS NOT NULL
      AND t.release_seen_at >= t.paired_at
      AND t.release_seen_at >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - interval '15 minutes'
    GROUP BY t.account_id;
END
$$;
REVOKE ALL ON FUNCTION public.platform_pos_readiness(integer) FROM PUBLIC;
