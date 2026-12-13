-- 54. aşama: hesap (profil, güvenlik, oturumlar), kişiye özel izin istisnası,
-- işlem geçmişi izni, destek talepleri, ayarlar merkezi (logo, çalışma
-- saatleri), İK karnesi ayarı.

-- ---------------------------------------------------------------------------
-- Kişiye ait (hesaplar arası) tablolar. `users` gibi hesaba bağlı değiller;
-- satır düzeyi güvenlik altındalar ve politikaları yalnızca oturumdaki
-- kişinin kendi satırlarına izin verir (app.user_id).
-- ---------------------------------------------------------------------------

-- Açık oturumlar ve cihazlar. Girişte açılır; jeton oturum kimliğini taşır.
CREATE TABLE "user_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_ip" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    -- LOGOUT, USER, OTHERS, PASSWORD, EMAIL
    "revoked_reason" TEXT,

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "user_sessions_user_id_created_at_idx" ON "user_sessions"("user_id", "created_at");
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- E-posta değişikliği: yeni adrese giden bağlantıyla onaylanır; onaylanana kadar eski adres geçerli.
CREATE TABLE "email_change_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "old_email" TEXT NOT NULL,
    "new_email" TEXT NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "confirmed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_change_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "email_change_requests_user_id_created_at_idx" ON "email_change_requests"("user_id", "created_at");
ALTER TABLE "email_change_requests" ADD CONSTRAINT "email_change_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Güvenlik olayları (parola, e-posta, oturum kapatma): yalnızca eklenir ve okunur.
CREATE TABLE "user_security_events" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_security_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "user_security_events_user_id_created_at_idx" ON "user_security_events"("user_id", "created_at");
ALTER TABLE "user_security_events" ADD CONSTRAINT "user_security_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "user_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY own_user ON "user_sessions" USING ("user_id" = app_current_user_id()) WITH CHECK ("user_id" = app_current_user_id());
ALTER TABLE "email_change_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "email_change_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY own_user ON "email_change_requests" USING ("user_id" = app_current_user_id()) WITH CHECK ("user_id" = app_current_user_id());
ALTER TABLE "user_security_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_security_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY own_user ON "user_security_events" USING ("user_id" = app_current_user_id()) WITH CHECK ("user_id" = app_current_user_id());

-- ---------------------------------------------------------------------------
-- Kişiye özel izin istisnası: rolden bağımsız tek kişilik ver / geri al.
-- ---------------------------------------------------------------------------
CREATE TABLE "member_permission_overrides" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "permission" TEXT NOT NULL,
    -- GRANT: rolde olmasa da verilir; REVOKE: rolde olsa da alınır.
    "effect" TEXT NOT NULL,
    "scope" "PermissionScope",
    "expires_at" TIMESTAMP(3),
    "note" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_permission_overrides_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "member_permission_overrides_effect_check" CHECK ("effect" IN ('GRANT', 'REVOKE')),
    CONSTRAINT "member_permission_overrides_scope_check" CHECK (("effect" = 'GRANT') = ("scope" IS NOT NULL))
);
CREATE UNIQUE INDEX "member_permission_overrides_membership_id_permission_key" ON "member_permission_overrides"("membership_id", "permission");
CREATE INDEX "member_permission_overrides_account_id_idx" ON "member_permission_overrides"("account_id");
ALTER TABLE "member_permission_overrides" ADD CONSTRAINT "member_permission_overrides_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "member_permission_overrides" ADD CONSTRAINT "member_permission_overrides_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Destek talepleri, yazışma ve ekler.
-- ---------------------------------------------------------------------------
CREATE TABLE "support_tickets" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    -- Hesap içinde sıra numarası (#12).
    "number" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    -- OPEN: destek ekibinden yanıt bekliyor; ANSWERED: ekip yanıtladı; CLOSED: kapandı.
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "phone" TEXT,
    "created_by_user_id" UUID,
    "created_by_membership_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_by_email" TEXT,
    -- Kendiliğinden eklenen bağlam: sayfa, tarayıcı, sürüm, ekran.
    "context" JSONB NOT NULL DEFAULT '{}',
    -- E-postayla yanıtlama adresindeki gizli parçanın özeti.
    "reply_secret_hash" TEXT NOT NULL,
    "message_count" INTEGER NOT NULL DEFAULT 0,
    "last_message_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_support_reply_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "closed_by_support" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "support_tickets_category_check" CHECK ("category" IN ('URGENT', 'TECHNICAL', 'SETUP', 'TRAINING', 'FEATURE', 'BILLING')),
    CONSTRAINT "support_tickets_status_check" CHECK ("status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
);
CREATE UNIQUE INDEX "support_tickets_account_id_number_key" ON "support_tickets"("account_id", "number");
CREATE UNIQUE INDEX "support_tickets_account_id_id_key" ON "support_tickets"("account_id", "id");
CREATE INDEX "support_tickets_status_last_message_at_idx" ON "support_tickets"("status", "last_message_at");
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "support_messages" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "from_support" BOOLEAN NOT NULL DEFAULT false,
    "author_user_id" UUID,
    "author_name" TEXT NOT NULL,
    -- PANEL, PLATFORM, EMAIL
    "channel" TEXT NOT NULL DEFAULT 'PANEL',
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "support_messages_account_id_id_key" ON "support_messages"("account_id", "id");
CREATE INDEX "support_messages_ticket_id_created_at_idx" ON "support_messages"("ticket_id", "created_at");
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_ticket_fkey" FOREIGN KEY ("account_id", "ticket_id") REFERENCES "support_tickets"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "support_attachments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_attachments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "support_attachments_ticket_id_idx" ON "support_attachments"("ticket_id");
ALTER TABLE "support_attachments" ADD CONSTRAINT "support_attachments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "support_attachments" ADD CONSTRAINT "support_attachments_ticket_fkey" FOREIGN KEY ("account_id", "ticket_id") REFERENCES "support_tickets"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "support_attachments" ADD CONSTRAINT "support_attachments_message_fkey" FOREIGN KEY ("account_id", "message_id") REFERENCES "support_messages"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- İşletme bilgileri ve şube çalışma saatleri.
-- ---------------------------------------------------------------------------
ALTER TABLE "businesses" ADD COLUMN "logo_key" TEXT,
ADD COLUMN "logo_mime" TEXT,
ADD COLUMN "logo_updated_at" TIMESTAMP(3),
ADD COLUMN "company_type" TEXT,
ADD COLUMN "address" TEXT,
ADD COLUMN "city" TEXT,
ADD COLUMN "district" TEXT,
ADD COLUMN "phone" TEXT,
ADD COLUMN "contact_email" TEXT;

CREATE TABLE "branch_working_hours" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    -- 0 = Pazartesi ... 6 = Pazar
    "weekday" INTEGER NOT NULL,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    -- Gün başından dakika. Kapanış açılıştan küçük ya da eşitse ertesi güne sarkar.
    "open_minute" INTEGER NOT NULL DEFAULT 540,
    "close_minute" INTEGER NOT NULL DEFAULT 1380,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_working_hours_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_working_hours_weekday_check" CHECK ("weekday" BETWEEN 0 AND 6),
    CONSTRAINT "branch_working_hours_minutes_check" CHECK ("open_minute" BETWEEN 0 AND 1439 AND "close_minute" BETWEEN 0 AND 1439)
);
CREATE UNIQUE INDEX "branch_working_hours_branch_id_weekday_key" ON "branch_working_hours"("branch_id", "weekday");
CREATE INDEX "branch_working_hours_account_id_idx" ON "branch_working_hours"("account_id");
ALTER TABLE "branch_working_hours" ADD CONSTRAINT "branch_working_hours_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_working_hours" ADD CONSTRAINT "branch_working_hours_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- İK karnesi ayarı (işletme başına ağırlıklar).
-- ---------------------------------------------------------------------------
CREATE TABLE "hr_score_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "weights" JSONB NOT NULL DEFAULT '{}',
    "grace_minutes" INTEGER NOT NULL DEFAULT 5,
    "staff_can_see" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hr_score_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hr_score_settings_business_id_key" ON "hr_score_settings"("business_id");
CREATE INDEX "hr_score_settings_account_id_idx" ON "hr_score_settings"("account_id");
ALTER TABLE "hr_score_settings" ADD CONSTRAINT "hr_score_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hr_score_settings" ADD CONSTRAINT "hr_score_settings_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "member_permission_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_permission_overrides" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "member_permission_overrides" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "support_tickets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "support_tickets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "support_tickets" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "support_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "support_messages" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "support_messages" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "support_attachments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "support_attachments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "support_attachments" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "branch_working_hours" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_working_hours" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_working_hours" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "hr_score_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hr_score_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "hr_score_settings" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- ---------------------------------------------------------------------------
-- Platform paneli: hesaplar arası destek talebi listesi. Önce oturumdaki
-- kişinin platform yöneticisi olduğu denetlenir (bkz. platform_admin).
-- `status`: open, answered, closed, active (kapanmamış), all.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_support_tickets(q text, status_filter text, lim int, off int)
  RETURNS TABLE (
    id uuid, account_id uuid, account_name text, number int, category text, subject text, status text,
    created_by_name text, created_by_email text, phone text, message_count int,
    last_message_at TIMESTAMP(3), last_support_reply_at TIMESTAMP(3), created_at TIMESTAMP(3), total_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY
    SELECT t."id", t."account_id", a."name", t."number", t."category", t."subject", t."status",
           t."created_by_name", t."created_by_email", t."phone", t."message_count",
           t."last_message_at", t."last_support_reply_at", t."created_at", count(*) OVER ()
    FROM "support_tickets" t
    JOIN "accounts" a ON a."id" = t."account_id"
    WHERE CASE coalesce(status_filter, 'active')
        WHEN 'all' THEN true
        WHEN 'active' THEN t."status" <> 'CLOSED'
        WHEN 'open' THEN t."status" = 'OPEN'
        WHEN 'answered' THEN t."status" = 'ANSWERED'
        WHEN 'closed' THEN t."status" = 'CLOSED'
        ELSE false END
      AND (q IS NULL OR q = '' OR t."subject" ILIKE '%' || q || '%' OR a."name" ILIKE '%' || q || '%'
           OR coalesce(t."created_by_email", '') ILIKE '%' || q || '%' OR t."created_by_name" ILIKE '%' || q || '%')
    ORDER BY (t."category" = 'URGENT' AND t."status" = 'OPEN') DESC, t."last_message_at" DESC, t."id"
    LIMIT greatest(least(lim, 200), 1) OFFSET greatest(off, 0);
  END
  $$;
REVOKE ALL ON FUNCTION platform_support_tickets(text, text, int, int) FROM PUBLIC;

-- Platform paneli: bir talebin hangi hesaba ait olduğu (ayrıntı ve yanıt için).
CREATE FUNCTION platform_support_ticket_account(ticket uuid) RETURNS uuid
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN (SELECT t."account_id" FROM "support_tickets" t WHERE t."id" = ticket);
  END
  $$;
REVOKE ALL ON FUNCTION platform_support_ticket_account(uuid) FROM PUBLIC;

-- E-postayla gelen destek yanıtı: adresteki talep kimliğinden hesabı bulur
-- (gizli parça uygulamada, hesabın kendi işleminde denetlenir).
CREATE FUNCTION support_ticket_account(ticket uuid) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT t."account_id" FROM "support_tickets" t WHERE t."id" = ticket $$;
REVOKE ALL ON FUNCTION support_ticket_account(uuid) FROM PUBLIC;

-- Yeni izinler mevcut rollere (bkz. 20270123000000_finance).
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'AUDIT_VIEW', 'ACCOUNT'),
  ('OWNER', 'SUPPORT_CREATE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'AUDIT_VIEW', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'SUPPORT_CREATE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'SUPPORT_CREATE', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
