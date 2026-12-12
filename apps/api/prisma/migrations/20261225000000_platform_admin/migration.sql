-- 18. aşama: süper yönetici (platform işletmecisi) paneli.
--
-- Platform yöneticileri hesaplardan bağımsızdır: hiçbir hesabın üyesi
-- olmadan bütün hesapları görebilir ve destek işlemleri yapabilirler.
-- Bu yetki yalnızca sunucuda, veritabanı sahibi rolüyle çalışan
-- `scripts/platform-admin.js` betiğiyle verilir; uygulama rolü yönetici
-- ekleyemez, silemez, rolünü değiştiremez.

-- Askıya alma bilgisi (yalnızca platform panelinde görünür).
ALTER TABLE "accounts" ADD COLUMN "suspended_at" TIMESTAMP(3);
ALTER TABLE "accounts" ADD COLUMN "suspended_reason" TEXT;

CREATE TYPE "PlatformRole" AS ENUM ('ADMIN', 'SUPPORT');

CREATE TABLE "platform_admins" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "role" "PlatformRole" NOT NULL DEFAULT 'SUPPORT',
  -- İki adımlı doğrulama (TOTP) anahtarı, şifreli (AES-256-GCM).
  "totp_secret" TEXT,
  -- Kurulumu henüz onaylanmamış anahtar.
  "totp_pending_secret" TEXT,
  "totp_enabled_at" TIMESTAMP(3),
  -- Son kabul edilen kodun zaman adımı: aynı kod iki kez kullanılamaz.
  "totp_last_step" BIGINT,
  "last_session_at" TIMESTAMP(3),
  "disabled_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "platform_admins_user_id_key" ON "platform_admins"("user_id");
ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Platform işlem kaydı. Hesap silinse de kalır (yabancı anahtar yok).
CREATE TABLE "platform_audit_logs" (
  "id" UUID NOT NULL,
  "actor_user_id" UUID,
  "action" TEXT NOT NULL,
  "account_id" UUID,
  "target_type" TEXT,
  "target_id" TEXT,
  "reason" TEXT,
  "meta" JSONB NOT NULL DEFAULT '{}',
  "ip" TEXT,
  "user_agent" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_audit_logs_created_at_idx" ON "platform_audit_logs"("created_at");
CREATE INDEX "platform_audit_logs_account_id_created_at_idx" ON "platform_audit_logs"("account_id", "created_at");

-- Salt okunur "hesabı görüntüle" oturumları (süreli).
CREATE TABLE "platform_view_sessions" (
  "id" UUID NOT NULL,
  "admin_user_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  -- Görüntülenen bakış açısı: hesabın sahibi.
  "viewed_user_id" UUID NOT NULL,
  "reason" TEXT NOT NULL,
  "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "ended_at" TIMESTAMP(3),
  CONSTRAINT "platform_view_sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_view_sessions_account_id_idx" ON "platform_view_sessions"("account_id");
CREATE INDEX "platform_view_sessions_admin_user_id_idx" ON "platform_view_sessions"("admin_user_id");

-- Oturumdaki kişi etkin bir platform yöneticisi mi?
CREATE FUNCTION platform_is_admin() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT EXISTS (
      SELECT 1 FROM "platform_admins"
      WHERE "user_id" = app_current_user_id() AND "disabled_at" IS NULL
    )
  $$;
REVOKE ALL ON FUNCTION platform_is_admin() FROM PUBLIC;

-- Yönetici kendi satırını görür ve yalnızca 2FA alanlarını günceller
-- (sütun yetkileri apply-app-role.js içinde).
ALTER TABLE "platform_admins" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_admins" FORCE ROW LEVEL SECURITY;
CREATE POLICY own_row_read ON "platform_admins" FOR SELECT
  USING ("user_id" = app_current_user_id());
CREATE POLICY own_row_update ON "platform_admins" FOR UPDATE
  USING ("user_id" = app_current_user_id() AND "disabled_at" IS NULL)
  WITH CHECK ("user_id" = app_current_user_id() AND "disabled_at" IS NULL);

-- İşlem kaydı: yalnızca yöneticiler okur; yönetici yalnızca kendi adına yazar.
ALTER TABLE "platform_audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_read ON "platform_audit_logs" FOR SELECT USING (platform_is_admin());
CREATE POLICY admin_insert ON "platform_audit_logs" FOR INSERT
  WITH CHECK (platform_is_admin() AND "actor_user_id" = app_current_user_id());

ALTER TABLE "platform_view_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_view_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_read ON "platform_view_sessions" FOR SELECT USING (platform_is_admin());
CREATE POLICY admin_insert ON "platform_view_sessions" FOR INSERT
  WITH CHECK (platform_is_admin() AND "admin_user_id" = app_current_user_id());
CREATE POLICY admin_update ON "platform_view_sessions" FOR UPDATE
  USING (platform_is_admin() AND "admin_user_id" = app_current_user_id())
  WITH CHECK (platform_is_admin() AND "admin_user_id" = app_current_user_id());

-- Hesaplar arası listeler. Her biri önce oturumdaki kişinin platform
-- yöneticisi olduğunu denetler; değilse hata verir. Uygulamadaki kontrol
-- atlansa bile başka bir kullanıcı bu listeleri okuyamaz.
CREATE FUNCTION platform_require_admin() RETURNS void
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  BEGIN
    IF NOT platform_is_admin() THEN
      RAISE EXCEPTION 'platform_admin_required' USING ERRCODE = '42501';
    END IF;
  END
  $$;
REVOKE ALL ON FUNCTION platform_require_admin() FROM PUBLIC;

-- Hesap listesi. `filter`: all, trial, trial_ended, active, past_due,
-- read_only, suspended, closing. `q`: hesap/işletme adı, sahip e-postası
-- ya da adı, fatura unvanı ya da vergi numarası, hesap kimliği.
CREATE FUNCTION platform_accounts(q text, filter text, now_at TIMESTAMP(3), lim int, off int)
  RETURNS TABLE (
    id uuid, name text, status text, trial_ends_at TIMESTAMP(3), access_ends_at TIMESTAMP(3),
    trial_denied_reason text, deletion_scheduled_for TIMESTAMP(3), suspended_at TIMESTAMP(3),
    created_at TIMESTAMP(3), subscription_status text, subscription_period text, branch_limit int,
    current_period_end TIMESTAMP(3), business_count int, branch_count int, member_count int,
    owner_name text, owner_email text, total_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  DECLARE pattern text := CASE WHEN coalesce(trim(q), '') = '' THEN NULL ELSE '%' || lower(trim(q)) || '%' END;
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY
    WITH base AS (
      SELECT a.*, s."status"::text AS sub_status, s."period"::text AS sub_period, s."branch_limit" AS sub_limit,
             s."current_period_end" AS sub_end,
             (SELECT u."full_name" FROM "memberships" m JOIN "roles" r ON r."id" = m."role_id" JOIN "users" u ON u."id" = m."user_id"
               WHERE m."account_id" = a."id" AND m."status" = 'ACTIVE' AND r."is_owner" ORDER BY m."created_at" LIMIT 1) AS o_name,
             (SELECT u."email" FROM "memberships" m JOIN "roles" r ON r."id" = m."role_id" JOIN "users" u ON u."id" = m."user_id"
               WHERE m."account_id" = a."id" AND m."status" = 'ACTIVE' AND r."is_owner" ORDER BY m."created_at" LIMIT 1) AS o_email
      FROM "accounts" a
      LEFT JOIN "subscriptions" s ON s."account_id" = a."id"
    ),
    filtered AS (
      SELECT b.* FROM base b
      WHERE (pattern IS NULL
        OR b."id"::text = lower(trim(q))
        OR lower(b."name") LIKE pattern
        OR EXISTS (SELECT 1 FROM "businesses" x WHERE x."account_id" = b."id" AND lower(x."name") LIKE pattern)
        OR EXISTS (SELECT 1 FROM "memberships" m JOIN "roles" r ON r."id" = m."role_id" JOIN "users" u ON u."id" = m."user_id"
                    WHERE m."account_id" = b."id" AND r."is_owner" AND (lower(u."email") LIKE pattern OR lower(u."full_name") LIKE pattern))
        OR EXISTS (SELECT 1 FROM "billing_profiles" p WHERE p."account_id" = b."id" AND (lower(p."name") LIKE pattern OR p."tax_id" LIKE pattern OR lower(p."email") LIKE pattern)))
      AND (CASE coalesce(filter, 'all')
        WHEN 'all' THEN true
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
    ORDER BY f."created_at" DESC, f."id"
    LIMIT greatest(least(lim, 200), 1) OFFSET greatest(off, 0);
  END
  $$;
REVOKE ALL ON FUNCTION platform_accounts(text, text, TIMESTAMP(3), int, int) FROM PUBLIC;

-- Ödemeler (varsayılan: başarısız olanlar), yeniden eskiye.
CREATE FUNCTION platform_payments(status_filter text, lim int, off int)
  RETURNS TABLE (
    id uuid, account_id uuid, account_name text, kind text, status text, provider text, total_kurus int,
    currency text, branch_count int, failure_reason text, created_at TIMESTAMP(3), subscription_status text, total_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY
    SELECT p."id", p."account_id", a."name", p."kind"::text, p."status"::text, p."provider", p."total_kurus", p."currency",
           p."branch_count", p."failure_reason", p."created_at", s."status"::text, count(*) OVER ()
    FROM "payments" p
    JOIN "accounts" a ON a."id" = p."account_id"
    LEFT JOIN "subscriptions" s ON s."account_id" = p."account_id"
    WHERE status_filter IS NULL OR status_filter = 'all' OR p."status"::text = upper(status_filter)
    ORDER BY p."created_at" DESC, p."id"
    LIMIT greatest(least(lim, 200), 1) OFFSET greatest(off, 0);
  END
  $$;
REVOKE ALL ON FUNCTION platform_payments(text, int, int) FROM PUBLIC;

-- Faturalar. `filter`: attention (elle kesilmeli ya da tekrar denenmeyecek
-- hata), retrying (tekrar denenecek), all.
CREATE FUNCTION platform_invoices(filter text, lim int, off int)
  RETURNS TABLE (
    id uuid, account_id uuid, account_name text, payment_id uuid, status text, provider text, number text,
    document_type text, description text, total_kurus int, attempts int, next_attempt_at TIMESTAMP(3),
    last_error text, created_at TIMESTAMP(3), total_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY
    SELECT i."id", i."account_id", a."name", i."payment_id", i."status"::text, i."provider", i."number",
           i."document_type"::text, i."description", i."total_kurus", i."attempts", i."next_attempt_at",
           i."last_error", i."created_at", count(*) OVER ()
    FROM "invoices" i
    JOIN "accounts" a ON a."id" = i."account_id"
    WHERE CASE coalesce(filter, 'attention')
      WHEN 'all' THEN true
      WHEN 'attention' THEN i."status" = 'MANUAL' OR (i."status" = 'FAILED' AND i."next_attempt_at" IS NULL)
      WHEN 'retrying' THEN i."status" IN ('PENDING', 'FAILED') AND i."next_attempt_at" IS NOT NULL
      ELSE false END
    ORDER BY i."created_at" DESC, i."id"
    LIMIT greatest(least(lim, 200), 1) OFFSET greatest(off, 0);
  END
  $$;
REVOKE ALL ON FUNCTION platform_invoices(text, int, int) FROM PUBLIC;

-- Gönderilemeyen abonelik e-postaları. `filter`: failed (vazgeçilmiş),
-- retrying (tekrar denenecek), all (hata almış her biri).
CREATE FUNCTION platform_failed_notices(filter text, lim int, off int)
  RETURNS TABLE (
    id uuid, account_id uuid, account_name text, kind text, attempts int, last_error text,
    sent_at TIMESTAMP(3), recipient_count int, release_at TIMESTAMP(3), created_at TIMESTAMP(3),
    gave_up boolean, total_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY
    SELECT n."id", n."account_id", a."name", n."kind"::text, n."attempts", n."last_error", n."sent_at",
           n."recipient_count", n."release_at", n."created_at",
           (n."sent_at" IS NOT NULL AND coalesce(n."recipient_count", 0) = 0), count(*) OVER ()
    FROM "billing_notices" n
    JOIN "accounts" a ON a."id" = n."account_id"
    WHERE n."last_error" IS NOT NULL
      AND CASE coalesce(filter, 'failed')
        WHEN 'all' THEN true
        WHEN 'failed' THEN n."sent_at" IS NOT NULL AND coalesce(n."recipient_count", 0) = 0
        WHEN 'retrying' THEN n."sent_at" IS NULL
        ELSE false END
    ORDER BY n."created_at" DESC, n."id"
    LIMIT greatest(least(lim, 200), 1) OFFSET greatest(off, 0);
  END
  $$;
REVOKE ALL ON FUNCTION platform_failed_notices(text, int, int) FROM PUBLIC;

-- Panelin ilk ekranındaki sayılar.
CREATE FUNCTION platform_overview(now_at TIMESTAMP(3))
  RETURNS TABLE (
    accounts int, trials int, trials_ending_3d int, trials_ended int, active int, past_due int,
    read_only int, suspended int, closing int, new_7d int, branches int,
    failed_payments_7d int, invoices_attention int, notices_failed int, active_views int
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY SELECT
      (SELECT count(*)::int FROM "accounts"),
      (SELECT count(*)::int FROM "accounts" WHERE "status" = 'TRIAL' AND "deletion_scheduled_for" IS NULL AND ("trial_ends_at" IS NULL OR "trial_ends_at" > now_at)),
      (SELECT count(*)::int FROM "accounts" WHERE "status" = 'TRIAL' AND "deletion_scheduled_for" IS NULL AND "trial_ends_at" > now_at AND "trial_ends_at" <= now_at + interval '3 days'),
      (SELECT count(*)::int FROM "accounts" WHERE "status" = 'TRIAL' AND "trial_ends_at" <= now_at),
      (SELECT count(*)::int FROM "accounts" WHERE "status" = 'ACTIVE' AND "deletion_scheduled_for" IS NULL AND ("access_ends_at" IS NULL OR "access_ends_at" > now_at)),
      (SELECT count(*)::int FROM "subscriptions" WHERE "status" = 'PAST_DUE'),
      (SELECT count(*)::int FROM "accounts" WHERE "status" <> 'SUSPENDED' AND ("status" = 'READ_ONLY' OR "deletion_scheduled_for" IS NOT NULL
          OR ("status" = 'TRIAL' AND "trial_ends_at" <= now_at) OR ("status" = 'ACTIVE' AND "access_ends_at" <= now_at))),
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
REVOKE ALL ON FUNCTION platform_overview(TIMESTAMP(3)) FROM PUBLIC;

-- Salt okunur görüntüleme jetonunun denetimi: kimlik kapısı, görüntüleme
-- oturumunu (yönetici bağlamı olmadan) okuyabilsin diye dar bir fonksiyon.
-- Yalnızca imzalı jetondaki oturum kimliğiyle tek satır döner; yöneticilik
-- kaldırıldıysa admin_ok false olur.
CREATE FUNCTION platform_view_session_check(session_id uuid)
  RETURNS TABLE (admin_user_id uuid, account_id uuid, viewed_user_id uuid, expires_at TIMESTAMP(3), ended_at TIMESTAMP(3), admin_ok boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT s."admin_user_id", s."account_id", s."viewed_user_id", s."expires_at", s."ended_at",
           EXISTS (SELECT 1 FROM "platform_admins" a WHERE a."user_id" = s."admin_user_id" AND a."disabled_at" IS NULL AND a."totp_enabled_at" IS NOT NULL)
    FROM "platform_view_sessions" s
    WHERE s."id" = session_id
  $$;
REVOKE ALL ON FUNCTION platform_view_session_check(uuid) FROM PUBLIC;
