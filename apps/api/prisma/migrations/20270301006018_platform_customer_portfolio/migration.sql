-- Hesap portföyü. Sayaçlarla aynı zaman pencereleri, sayfalama öncesi süzme.
-- Teknik destek, fatura bilgileriyle arama yapamaz ve abonelik bilgilerini alamaz.
CREATE OR REPLACE FUNCTION platform_accounts(q text, filter text, now_at TIMESTAMP(3), lim int, off int)
  RETURNS TABLE (
    id uuid, name text, status text, trial_ends_at TIMESTAMP(3), access_ends_at TIMESTAMP(3),
    trial_denied_reason text, deletion_scheduled_for TIMESTAMP(3), suspended_at TIMESTAMP(3),
    created_at TIMESTAMP(3), subscription_status text, subscription_period text, branch_limit int,
    current_period_end TIMESTAMP(3), business_count int, branch_count int, member_count int,
    owner_name text, owner_email text, total_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
  $$
  DECLARE
    billing boolean;
    pattern text := CASE WHEN coalesce(trim(q), '') = '' THEN NULL ELSE '%' || lower(trim(q)) || '%' END;
  BEGIN
    PERFORM platform_require_admin();
    SELECT EXISTS (SELECT 1 FROM public.platform_admins p WHERE p.user_id = app_current_user_id()
      AND p.disabled_at IS NULL AND p.role IN ('ADMIN', 'OPERATIONS')) INTO billing;
    IF NOT billing AND filter IN ('active', 'past_due', 'at_capacity') THEN RETURN; END IF;
    RETURN QUERY
    WITH base AS (
      SELECT a.*, s."status"::text AS sub_status, s."period"::text AS sub_period, s."branch_limit" AS sub_limit,
             s."current_period_end" AS sub_end,
             (SELECT u."full_name" FROM "memberships" m JOIN "roles" r ON r."id" = m."role_id" JOIN "users" u ON u."id" = m."user_id"
               WHERE m."account_id" = a."id" AND m."status" = 'ACTIVE' AND r."is_owner" ORDER BY m."created_at" LIMIT 1) AS o_name,
             (SELECT u."email" FROM "memberships" m JOIN "roles" r ON r."id" = m."role_id" JOIN "users" u ON u."id" = m."user_id"
               WHERE m."account_id" = a."id" AND m."status" = 'ACTIVE' AND r."is_owner" ORDER BY m."created_at" LIMIT 1) AS o_email
      FROM "accounts" a
      LEFT JOIN "subscriptions" s ON billing AND s."account_id" = a."id"
    ),
    filtered AS (
      SELECT b.* FROM base b
      WHERE (pattern IS NULL
        OR b."id"::text = lower(trim(q))
        OR lower(b."name") LIKE pattern
        OR EXISTS (SELECT 1 FROM "businesses" x WHERE x."account_id" = b."id" AND lower(x."name") LIKE pattern)
        OR EXISTS (SELECT 1 FROM "memberships" m JOIN "roles" r ON r."id" = m."role_id" JOIN "users" u ON u."id" = m."user_id"
                    WHERE m."account_id" = b."id" AND r."is_owner" AND (lower(u."email") LIKE pattern OR lower(u."full_name") LIKE pattern))
        OR EXISTS (SELECT 1 FROM "branches" br WHERE br."account_id" = b."id" AND br."archived_at" IS NULL AND lower(br."name") LIKE pattern)
        OR (billing AND EXISTS (SELECT 1 FROM "billing_profiles" p WHERE p."account_id" = b."id" AND (lower(p."name") LIKE pattern OR p."tax_id" LIKE pattern OR lower(p."email") LIKE pattern))))
      AND (CASE coalesce(filter, 'all')
        WHEN 'all' THEN true
        WHEN 'new_7d' THEN b."created_at" > now_at - interval '7 days'
        WHEN 'trial_ending_3d' THEN b."status" = 'TRIAL' AND b."deletion_scheduled_for" IS NULL
          AND b."trial_ends_at" > now_at AND b."trial_ends_at" <= now_at + interval '3 days'
        WHEN 'multi_branch' THEN EXISTS (SELECT 1 FROM "branches" x WHERE x."account_id" = b."id" AND x."archived_at" IS NULL OFFSET 1)
        WHEN 'no_branch' THEN NOT EXISTS (SELECT 1 FROM "branches" x WHERE x."account_id" = b."id" AND x."archived_at" IS NULL)
        WHEN 'at_capacity' THEN b.sub_status IN ('ACTIVE','PAST_DUE') AND b.sub_limit IS NOT NULL
          AND (SELECT count(*) FROM "branches" x WHERE x."account_id" = b."id" AND x."archived_at" IS NULL) >= b.sub_limit
        WHEN 'trial' THEN b."status" = 'TRIAL' AND b."deletion_scheduled_for" IS NULL AND (b."trial_ends_at" IS NULL OR b."trial_ends_at" > now_at)
        WHEN 'trial_ended' THEN b."status" = 'TRIAL' AND b."trial_ends_at" IS NOT NULL AND b."trial_ends_at" <= now_at
        WHEN 'active' THEN b."status" = 'ACTIVE' AND b."deletion_scheduled_for" IS NULL AND (b."access_ends_at" IS NULL OR b."access_ends_at" > now_at)
        WHEN 'past_due' THEN b.sub_status = 'PAST_DUE'
        WHEN 'read_only' THEN b."status" <> 'SUSPENDED' AND (b."status" = 'READ_ONLY' OR b."deletion_scheduled_for" IS NOT NULL
          OR (b."status" = 'TRIAL' AND b."trial_ends_at" IS NOT NULL AND b."trial_ends_at" <= now_at)
          OR (b."status" = 'ACTIVE' AND b."access_ends_at" IS NOT NULL AND b."access_ends_at" <= now_at))
        WHEN 'suspended' THEN b."status" = 'SUSPENDED'
        WHEN 'closing' THEN b."deletion_scheduled_for" IS NOT NULL
        ELSE false END)
    )
    SELECT f."id", f."name", f."status"::text, f."trial_ends_at", f."access_ends_at", f."trial_denied_reason"::text,
           f."deletion_scheduled_for", f."suspended_at", f."created_at", f.sub_status, f.sub_period, f.sub_limit, f.sub_end,
           (SELECT count(*)::int FROM "businesses" x WHERE x."account_id" = f."id" AND x."archived_at" IS NULL),
           (SELECT count(*)::int FROM "branches" x WHERE x."account_id" = f."id" AND x."archived_at" IS NULL),
           (SELECT count(*)::int FROM "memberships" x WHERE x."account_id" = f."id" AND x."status" = 'ACTIVE'),
           f.o_name, f.o_email, count(*) OVER ()
    FROM filtered f
    ORDER BY CASE WHEN filter = 'trial_ending_3d' THEN f."trial_ends_at" END ASC, f."created_at" DESC, f."id"
    LIMIT greatest(least(lim, 200), 1) OFFSET greatest(off, 0);
  END
  $$;
