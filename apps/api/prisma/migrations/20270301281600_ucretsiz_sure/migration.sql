-- Platform sahibi istediği hesaba ya da şubeye, standart abonelik veya tek bir ek modül için
-- ücretsiz gün, ay ya da yıl tanımlar. Ödeme kaydı oluşmaz; hak bitiş anında kendiliğinden düşer.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, payments IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Hesap ve ödeme tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE "accounts" ADD COLUMN "free_access_from" TIMESTAMP(3), ADD COLUMN "free_access_until" TIMESTAMP(3), ADD COLUMN "free_grants_until" TIMESTAMP(3);

CREATE TABLE "account_free_grants" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "branch_id" UUID,
  "module" TEXT,
  "amount" INTEGER NOT NULL CHECK ("amount" > 0),
  "unit" TEXT NOT NULL CHECK ("unit" IN ('DAY', 'MONTH', 'YEAR')),
  "starts_at" TIMESTAMP(3) NOT NULL,
  "ends_at" TIMESTAMP(3) NOT NULL,
  "reason" TEXT NOT NULL,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMP(3),
  CONSTRAINT "account_free_grants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "account_free_grants_order" CHECK ("ends_at" > "starts_at"),
  CONSTRAINT "account_free_grants_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "account_free_grants_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "account_free_grants_account_id_ends_at_idx" ON "account_free_grants"("account_id", "ends_at");

-- Ücretsiz süreye denk gelen bölüm yenilemede kuponsuz indirim olarak yazılır.
ALTER TABLE payments DROP CONSTRAINT payment_coupon_valid, ADD CONSTRAINT payment_coupon_valid CHECK (
  (coupon_code IS NULL AND discount_kurus = 0) OR
  (kind = 'NEW' AND coupon_code IS NOT NULL AND coupon_code ~ '^[A-Z0-9_-]{4,40}$' AND discount_kurus > 0) OR
  (kind = 'RENEWAL' AND coupon_code IS NULL AND discount_kurus > 0)
);

-- Hesap kendi ücretsiz süresini okur; yazmak yalnız platform sahibinin işidir.
ALTER TABLE "account_free_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "account_free_grants" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_read ON "account_free_grants" FOR SELECT USING ("account_id" = app_current_account_id());
CREATE POLICY platform_write ON "account_free_grants" USING ("account_id" = app_current_account_id() AND EXISTS (
  SELECT 1 FROM "platform_admins" a WHERE a."user_id" = app_current_user_id()
    AND a."disabled_at" IS NULL AND a."role" = 'ADMIN' AND a."totp_enabled_at" IS NOT NULL
));

-- Hesap listesi durumu her satır için hesaplar; ücretsiz sürenin sonunu buradan alır.
CREATE FUNCTION platform_account_free_until(ids uuid[])
  RETURNS TABLE (id uuid, free_access_from TIMESTAMP(3), free_access_until TIMESTAMP(3))
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY SELECT a."id", a."free_access_from", a."free_access_until" FROM "accounts" a WHERE a."id" = ANY(ids) AND a."free_access_until" IS NOT NULL;
  END
  $$;
REVOKE ALL ON FUNCTION platform_account_free_until(uuid[]) FROM PUBLIC;

-- Aşağıdaki iki işlev önceki tanımın aynısıdır; ücretsiz süresi süren hesap "bitti" değil "etkin" sayılır.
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
        WHEN 'trial_ended' THEN b."status" = 'TRIAL' AND b."trial_ends_at" IS NOT NULL AND b."trial_ends_at" <= now_at AND NOT coalesce(b."free_access_from" <= now_at AND b."free_access_until" > now_at, false)
        WHEN 'active' THEN b."deletion_scheduled_for" IS NULL AND (
          (b."status" = 'ACTIVE' AND (b."access_ends_at" IS NULL OR b."access_ends_at" > now_at OR coalesce(b."free_access_from" <= now_at AND b."free_access_until" > now_at, false)))
          OR (b."status" = 'TRIAL' AND b."trial_ends_at" <= now_at AND coalesce(b."free_access_from" <= now_at AND b."free_access_until" > now_at, false)))
        WHEN 'past_due' THEN b.sub_status = 'PAST_DUE'
        WHEN 'read_only' THEN b."status" <> 'SUSPENDED' AND (b."status" = 'READ_ONLY' OR b."deletion_scheduled_for" IS NOT NULL
          OR (NOT coalesce(b."free_access_from" <= now_at AND b."free_access_until" > now_at, false) AND (
            (b."status" = 'TRIAL' AND b."trial_ends_at" IS NOT NULL AND b."trial_ends_at" <= now_at)
            OR (b."status" = 'ACTIVE' AND b."access_ends_at" IS NOT NULL AND b."access_ends_at" <= now_at))))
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
CREATE OR REPLACE FUNCTION platform_overview(now_at TIMESTAMP(3))
  RETURNS TABLE (
    accounts int, trials int, trials_ending_3d int, trials_ended int, active int, past_due int,
    read_only int, suspended int, closing int, new_7d int, branches int,
    failed_payments_7d int, invoices_attention int, notices_failed int, active_views int
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY SELECT
      (SELECT count(*)::int FROM "accounts"),
      (SELECT count(*)::int FROM "accounts" WHERE "status" = 'TRIAL' AND "deletion_scheduled_for" IS NULL AND ("trial_ends_at" IS NULL OR "trial_ends_at" > now_at)),
      (SELECT count(*)::int FROM "accounts" WHERE "status" = 'TRIAL' AND "deletion_scheduled_for" IS NULL AND "trial_ends_at" > now_at AND "trial_ends_at" <= now_at + interval '3 days'),
      (SELECT count(*)::int FROM "accounts" WHERE "status" = 'TRIAL' AND "trial_ends_at" <= now_at AND NOT coalesce("free_access_from" <= now_at AND "free_access_until" > now_at, false)),
      (SELECT count(*)::int FROM "accounts" WHERE "deletion_scheduled_for" IS NULL AND (
          ("status" = 'ACTIVE' AND ("access_ends_at" IS NULL OR "access_ends_at" > now_at OR coalesce("free_access_from" <= now_at AND "free_access_until" > now_at, false)))
          OR ("status" = 'TRIAL' AND "trial_ends_at" <= now_at AND coalesce("free_access_from" <= now_at AND "free_access_until" > now_at, false)))),
      (SELECT count(*)::int FROM "subscriptions" WHERE "status" = 'PAST_DUE'),
      (SELECT count(*)::int FROM "accounts" WHERE "status" <> 'SUSPENDED' AND ("status" = 'READ_ONLY' OR "deletion_scheduled_for" IS NOT NULL
          OR (NOT coalesce("free_access_from" <= now_at AND "free_access_until" > now_at, false) AND (("status" = 'TRIAL' AND "trial_ends_at" <= now_at) OR ("status" = 'ACTIVE' AND "access_ends_at" <= now_at))))),
      (SELECT count(*)::int FROM "accounts" WHERE "status" = 'SUSPENDED'),
      (SELECT count(*)::int FROM "accounts" WHERE "deletion_scheduled_for" IS NOT NULL),
      (SELECT count(*)::int FROM "accounts" WHERE "created_at" > now_at - interval '7 days'),
      (SELECT count(*)::int FROM "branches" WHERE "archived_at" IS NULL),
      (SELECT count(*)::int FROM "payments" WHERE "status" = 'FAILED' AND "kind" <> 'CARD_UPDATE' AND "created_at" > now_at - interval '7 days'),
      (SELECT count(*)::int FROM "invoices" WHERE "status" = 'MANUAL' OR ("status" = 'FAILED' AND "next_attempt_at" IS NULL)),
      (SELECT count(*)::int FROM "billing_notices" WHERE "last_error" IS NOT NULL AND "sent_at" IS NOT NULL AND coalesce("recipient_count", 0) = 0),
      (SELECT count(*)::int FROM "platform_view_sessions" WHERE "ended_at" IS NULL AND "expires_at" > now_at);
  END
  $$;
