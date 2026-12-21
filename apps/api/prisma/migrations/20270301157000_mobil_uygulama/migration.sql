-- Müşteri uygulaması (k-mobil): içerik (hikâye, slider, açılış duyurusu), üye oturumu ve SMS girişi,
-- tarayıcı bildirimi (anahtarlar sunucuda üretilir), bildirim kampanyası ve gönderim kaydı,
-- üyeden üyeye puan hediyesi, uygulamadan ödeme (sahte sağlayıcı).

CREATE TABLE "mobile_contents" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "image_url" TEXT,
    "frames" JSONB,
    "link_url" TEXT,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "view_count" INTEGER NOT NULL DEFAULT 0,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "mobile_contents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_contents_kind_check" CHECK ("kind" IN ('STORY', 'SLIDER', 'POPUP')),
    CONSTRAINT "mobile_contents_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_contents_account_id_idx" ON "mobile_contents"("account_id");
CREATE INDEX "mobile_contents_business_kind_idx" ON "mobile_contents"("business_id", "kind", "sort_order");
ALTER TABLE "mobile_contents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_contents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_contents"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "mobile_member_sessions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "last_seen_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_member_sessions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_member_sessions_method_check" CHECK ("method" IN ('JOIN', 'SMS')),
    CONSTRAINT "mobile_member_sessions_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_member_sessions_account_id_idx" ON "mobile_member_sessions"("account_id");
CREATE INDEX "mobile_member_sessions_member_id_idx" ON "mobile_member_sessions"("member_id");
ALTER TABLE "mobile_member_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_member_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_member_sessions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "mobile_login_codes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_login_codes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_login_codes_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_login_codes_account_id_idx" ON "mobile_login_codes"("account_id");
CREATE INDEX "mobile_login_codes_member_created_idx" ON "mobile_login_codes"("member_id", "created_at");
ALTER TABLE "mobile_login_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_login_codes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_login_codes"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "mobile_push_keys" (
    "account_id" UUID NOT NULL,
    "public_key" TEXT NOT NULL,
    "private_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_push_keys_pkey" PRIMARY KEY ("account_id"),
    CONSTRAINT "mobile_push_keys_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "mobile_push_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_push_keys" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_push_keys"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "mobile_push_subscriptions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "fail_count" INTEGER NOT NULL DEFAULT 0,
    "last_success_at" TIMESTAMP(3),
    "disabled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_push_subscriptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_push_subscriptions_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_push_subscriptions_member_id_idx" ON "mobile_push_subscriptions"("member_id");
CREATE UNIQUE INDEX "mobile_push_subscriptions_account_id_endpoint_key" ON "mobile_push_subscriptions"("account_id", "endpoint");
ALTER TABLE "mobile_push_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_push_subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_push_subscriptions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "mobile_push_campaigns" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "url" TEXT,
    "audience" TEXT NOT NULL DEFAULT 'ALL',
    "audience_value" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "targeted" INTEGER NOT NULL DEFAULT 0,
    "delivered" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMP(3),
    "sent_by_name" TEXT,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_push_campaigns_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_push_campaigns_audience_check" CHECK ("audience" IN ('ALL', 'MIN_BALANCE', 'INACTIVE')),
    CONSTRAINT "mobile_push_campaigns_status_check" CHECK ("status" IN ('DRAFT', 'SENT')),
    CONSTRAINT "mobile_push_campaigns_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_push_campaigns_account_id_idx" ON "mobile_push_campaigns"("account_id");
CREATE INDEX "mobile_push_campaigns_business_created_idx" ON "mobile_push_campaigns"("business_id", "created_at");
ALTER TABLE "mobile_push_campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_push_campaigns" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_push_campaigns"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "mobile_push_deliveries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "campaign_id" UUID,
    "member_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "devices" INTEGER NOT NULL DEFAULT 0,
    "opened_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_push_deliveries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_push_deliveries_kind_check" CHECK ("kind" IN ('CAMPAIGN', 'GIFT')),
    CONSTRAINT "mobile_push_deliveries_status_check" CHECK ("status" IN ('SENT', 'FAILED', 'NO_DEVICE')),
    CONSTRAINT "mobile_push_deliveries_campaign_fkey" FOREIGN KEY ("campaign_id") REFERENCES "mobile_push_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "mobile_push_deliveries_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_push_deliveries_account_id_idx" ON "mobile_push_deliveries"("account_id");
CREATE INDEX "mobile_push_deliveries_campaign_id_idx" ON "mobile_push_deliveries"("campaign_id");
CREATE INDEX "mobile_push_deliveries_member_created_idx" ON "mobile_push_deliveries"("member_id", "created_at");
ALTER TABLE "mobile_push_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_push_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_push_deliveries"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "mobile_point_gifts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "from_member_id" UUID NOT NULL,
    "to_member_id" UUID NOT NULL,
    "points" INTEGER NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_point_gifts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_point_gifts_points_check" CHECK ("points" > 0 AND "from_member_id" <> "to_member_id"),
    CONSTRAINT "mobile_point_gifts_from_fkey" FOREIGN KEY ("account_id", "from_member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "mobile_point_gifts_to_fkey" FOREIGN KEY ("account_id", "to_member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_point_gifts_account_id_idx" ON "mobile_point_gifts"("account_id");
CREATE INDEX "mobile_point_gifts_from_created_idx" ON "mobile_point_gifts"("from_member_id", "created_at");
CREATE INDEX "mobile_point_gifts_to_created_idx" ON "mobile_point_gifts"("to_member_id", "created_at");
CREATE INDEX "mobile_point_gifts_business_created_idx" ON "mobile_point_gifts"("business_id", "created_at");
ALTER TABLE "mobile_point_gifts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_point_gifts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_point_gifts"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "mobile_payments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "note" TEXT,
    "provider" TEXT NOT NULL,
    "provider_ref" TEXT,
    "status" TEXT NOT NULL,
    "closed_at" TIMESTAMP(3),
    "closed_by_name" TEXT,
    "close_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_payments_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "mobile_payments_status_check" CHECK ("status" IN ('PAID', 'FAILED', 'REFUNDED', 'CANCELLED')),
    CONSTRAINT "mobile_payments_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_payments_account_id_idx" ON "mobile_payments"("account_id");
CREATE INDEX "mobile_payments_business_created_idx" ON "mobile_payments"("business_id", "created_at");
CREATE INDEX "mobile_payments_member_created_idx" ON "mobile_payments"("member_id", "created_at");
ALTER TABLE "mobile_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_payments"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

