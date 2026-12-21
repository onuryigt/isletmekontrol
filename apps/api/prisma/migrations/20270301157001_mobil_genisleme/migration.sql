-- Müşteri uygulaması ikinci tur (k-mobil): puanla alınan hediye kataloğu ve kasada okutulan teslim kodu,
-- ziyaret/sipariş değerlendirmesi ve panel yanıtı, üye profili (doğum günü, bildirim tercihi),
-- otomatik bildirim kuralları ve tekrar engeli, uygulamadan masaya sipariş bağı, şube bilgisi (saat, telefon),
-- günlük etkin üye ve hikâye görüntülenme sayımı; kampanya gönderimi kuyruğa alınır.

-- Kampanya kuyruğu: gönder düğmesi kampanyayı sıraya koyar, zamanlayıcı parça parça gönderir.
ALTER TABLE "mobile_push_campaigns" DROP CONSTRAINT "mobile_push_campaigns_status_check";
ALTER TABLE "mobile_push_campaigns" ADD CONSTRAINT "mobile_push_campaigns_status_check" CHECK ("status" IN ('DRAFT', 'QUEUED', 'SENDING', 'SENT'));
ALTER TABLE "mobile_push_campaigns" ADD COLUMN "queued_at" TIMESTAMP(3);
ALTER TABLE "mobile_push_campaigns" ADD COLUMN "cursor" UUID;
ALTER TABLE "mobile_push_campaigns" ADD COLUMN "no_device" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "mobile_push_campaigns_status_idx" ON "mobile_push_campaigns"("status");

ALTER TABLE "mobile_push_deliveries" DROP CONSTRAINT "mobile_push_deliveries_kind_check";
ALTER TABLE "mobile_push_deliveries" ADD CONSTRAINT "mobile_push_deliveries_kind_check" CHECK ("kind" IN ('CAMPAIGN', 'GIFT', 'AUTO', 'REPLY', 'REDEMPTION'));
ALTER TABLE "mobile_push_deliveries" ADD COLUMN "rule_kind" TEXT;
CREATE INDEX "mobile_push_deliveries_business_created_idx" ON "mobile_push_deliveries"("business_id", "created_at");

-- Hediye kataloğu.
CREATE TABLE "mobile_gift_products" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "image_url" TEXT,
    "points" INTEGER NOT NULL,
    "stock" INTEGER,
    "per_member_limit" INTEGER,
    "valid_days" INTEGER NOT NULL DEFAULT 30,
    "min_visits" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "mobile_gift_products_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_gift_products_values_check" CHECK ("points" > 0 AND ("stock" IS NULL OR "stock" >= 0) AND ("per_member_limit" IS NULL OR "per_member_limit" > 0) AND "valid_days" BETWEEN 1 AND 365 AND "min_visits" >= 0),
    CONSTRAINT "mobile_gift_products_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mobile_gift_products_account_id_id_key" ON "mobile_gift_products"("account_id", "id");
CREATE INDEX "mobile_gift_products_account_id_idx" ON "mobile_gift_products"("account_id");
CREATE INDEX "mobile_gift_products_business_idx" ON "mobile_gift_products"("business_id", "sort_order");
ALTER TABLE "mobile_gift_products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_gift_products" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_gift_products"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "mobile_gift_redemptions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "product_name" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "closed_at" TIMESTAMP(3),
    "closed_by_name" TEXT,
    "branch_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_gift_redemptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_gift_redemptions_values_check" CHECK ("points" > 0 AND "status" IN ('ISSUED', 'REDEEMED', 'CANCELLED', 'EXPIRED')),
    CONSTRAINT "mobile_gift_redemptions_product_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "mobile_gift_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "mobile_gift_redemptions_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_gift_redemptions_account_id_idx" ON "mobile_gift_redemptions"("account_id");
-- Açık kod işletmede tektir (kasada okutulan kod tek kayda çözülür).
CREATE UNIQUE INDEX "mobile_gift_redemptions_open_code_key" ON "mobile_gift_redemptions"("business_id", "code") WHERE "status" = 'ISSUED';
CREATE INDEX "mobile_gift_redemptions_member_idx" ON "mobile_gift_redemptions"("member_id", "created_at");
CREATE INDEX "mobile_gift_redemptions_due_idx" ON "mobile_gift_redemptions"("status", "expires_at");
ALTER TABLE "mobile_gift_redemptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_gift_redemptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_gift_redemptions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Değerlendirme (ziyaret = satış, sipariş = uygulamadan sipariş) ve panel yanıtı.
CREATE TABLE "mobile_ratings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "ref_id" UUID NOT NULL,
    "branch_id" UUID,
    "stars" INTEGER NOT NULL,
    "comment" TEXT,
    "reply" TEXT,
    "replied_at" TIMESTAMP(3),
    "replied_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_ratings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_ratings_values_check" CHECK ("kind" IN ('VISIT', 'ORDER') AND "stars" BETWEEN 1 AND 5),
    CONSTRAINT "mobile_ratings_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_ratings_account_id_idx" ON "mobile_ratings"("account_id");
CREATE UNIQUE INDEX "mobile_ratings_member_ref_key" ON "mobile_ratings"("member_id", "kind", "ref_id");
CREATE INDEX "mobile_ratings_business_idx" ON "mobile_ratings"("business_id", "created_at");
ALTER TABLE "mobile_ratings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_ratings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_ratings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Üye profili: doğum günü ve otomatik bildirim tercihi.
CREATE TABLE "mobile_member_profiles" (
    "member_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "birth_month" INTEGER,
    "birth_day" INTEGER,
    "auto_off" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "mobile_member_profiles_pkey" PRIMARY KEY ("member_id"),
    CONSTRAINT "mobile_member_profiles_birth_check" CHECK (("birth_month" IS NULL AND "birth_day" IS NULL) OR ("birth_month" BETWEEN 1 AND 12 AND "birth_day" BETWEEN 1 AND 31)),
    CONSTRAINT "mobile_member_profiles_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_member_profiles_account_id_idx" ON "mobile_member_profiles"("account_id");
CREATE INDEX "mobile_member_profiles_birth_idx" ON "mobile_member_profiles"("business_id", "birth_month", "birth_day");
ALTER TABLE "mobile_member_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_member_profiles" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_member_profiles"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Otomatik bildirim kuralları (doğum günü, X gün gelmeyen, puanı sona erecek).
CREATE TABLE "mobile_auto_rules" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "days" INTEGER NOT NULL DEFAULT 30,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "bonus_points" INTEGER NOT NULL DEFAULT 0,
    "send_hour" INTEGER NOT NULL DEFAULT 11,
    "last_run_on" DATE,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "mobile_auto_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_auto_rules_values_check" CHECK ("kind" IN ('BIRTHDAY', 'INACTIVE', 'EXPIRING') AND "days" BETWEEN 1 AND 365 AND "bonus_points" >= 0 AND "send_hour" BETWEEN 8 AND 21),
    CONSTRAINT "mobile_auto_rules_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mobile_auto_rules_account_id_id_key" ON "mobile_auto_rules"("account_id", "id");
CREATE UNIQUE INDEX "mobile_auto_rules_business_kind_key" ON "mobile_auto_rules"("business_id", "kind");
CREATE INDEX "mobile_auto_rules_account_id_idx" ON "mobile_auto_rules"("account_id");
ALTER TABLE "mobile_auto_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_auto_rules" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_auto_rules"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Aynı üyeye aynı dönem için ikinci otomatik bildirim gitmez.
CREATE TABLE "mobile_auto_sends" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "period_key" TEXT NOT NULL,
    "delivery_id" UUID,
    "bonus_points" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_auto_sends_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_auto_sends_rule_fkey" FOREIGN KEY ("account_id", "rule_id") REFERENCES "mobile_auto_rules"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "mobile_auto_sends_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_auto_sends_account_id_idx" ON "mobile_auto_sends"("account_id");
CREATE UNIQUE INDEX "mobile_auto_sends_once_key" ON "mobile_auto_sends"("rule_id", "member_id", "period_key");
CREATE INDEX "mobile_auto_sends_member_idx" ON "mobile_auto_sends"("member_id", "created_at");
ALTER TABLE "mobile_auto_sends" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_auto_sends" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_auto_sends"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Uygulamadan verilen masa siparişi: mevcut QR isteğine ve adisyona bağ.
CREATE TABLE "mobile_orders" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "qr_request_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "pay_mode" TEXT NOT NULL DEFAULT 'CASHIER',
    "payment_id" UUID,
    "card_linked" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mobile_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_orders_pay_mode_check" CHECK ("pay_mode" IN ('CASHIER', 'APP')),
    CONSTRAINT "mobile_orders_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_orders_account_id_idx" ON "mobile_orders"("account_id");
CREATE UNIQUE INDEX "mobile_orders_qr_request_key" ON "mobile_orders"("account_id", "qr_request_id");
CREATE INDEX "mobile_orders_member_idx" ON "mobile_orders"("member_id", "created_at");
CREATE INDEX "mobile_orders_business_idx" ON "mobile_orders"("business_id", "created_at");
ALTER TABLE "mobile_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_orders"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Şube bilgisi (uygulamada gösterilir): haftalık saatler, telefon, görünürlük.
CREATE TABLE "mobile_branch_infos" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "hours" JSONB,
    "phone" TEXT,
    "note" TEXT,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_name" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "mobile_branch_infos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mobile_branch_infos_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_branch_infos_account_id_idx" ON "mobile_branch_infos"("account_id");
CREATE UNIQUE INDEX "mobile_branch_infos_branch_key" ON "mobile_branch_infos"("account_id", "branch_id");
ALTER TABLE "mobile_branch_infos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_branch_infos" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_branch_infos"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Rapor sayaçları: günlük etkin üye ve günlük hikâye/duyuru görüntülenmesi.
CREATE TABLE "mobile_activity_days" (
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    CONSTRAINT "mobile_activity_days_pkey" PRIMARY KEY ("account_id", "member_id", "day"),
    CONSTRAINT "mobile_activity_days_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_activity_days_account_id_idx" ON "mobile_activity_days"("account_id");
CREATE INDEX "mobile_activity_days_business_day_idx" ON "mobile_activity_days"("business_id", "day");
ALTER TABLE "mobile_activity_days" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_activity_days" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_activity_days"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "mobile_content_view_days" (
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "content_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "mobile_content_view_days_pkey" PRIMARY KEY ("account_id", "content_id", "day"),
    CONSTRAINT "mobile_content_view_days_content_fkey" FOREIGN KEY ("content_id") REFERENCES "mobile_contents"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mobile_content_view_days_account_id_idx" ON "mobile_content_view_days"("account_id");
CREATE INDEX "mobile_content_view_days_business_day_idx" ON "mobile_content_view_days"("business_id", "day");
ALTER TABLE "mobile_content_view_days" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mobile_content_view_days" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mobile_content_view_days"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcı: işi olan hesaplar (satır güvenliğini aşmadan yalnız hesap kimliği döner).
CREATE FUNCTION mobile_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT account_id FROM mobile_push_campaigns WHERE status IN ('QUEUED', 'SENDING')
  UNION
  SELECT account_id FROM mobile_auto_rules WHERE active
  UNION
  SELECT account_id FROM mobile_gift_redemptions WHERE status = 'ISSUED' AND expires_at < now() AT TIME ZONE 'UTC'
$$;
REVOKE ALL ON FUNCTION mobile_due_accounts() FROM PUBLIC;
