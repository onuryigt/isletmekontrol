-- Genel merkez ağ yönetimi (kapanış turu, k-ag ekibi): bölgeler, şube
-- formatı ve profili, durum geçmişi, açılış projeleri, şube belgeleri,
-- ürün lansmanı ve şube hazırlığı, çok şubeye tek seferde görev dağıtma.
--
-- Bütün tablolar hesaba aittir: RLS + FORCE + tenant_isolation. Şubeye
-- bağlı satırlar (account_id, branch_id) bileşik anahtarıyla şubeye bağlanır;
-- şube silinirse satırlar da silinir.

-- Bölge ve alan: parent_id boşsa bölge, doluysa o bölgenin alanı (iki kat).
CREATE TABLE "network_regions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" VARCHAR(80) NOT NULL,
    "code" VARCHAR(20),
    "manager_membership_id" UUID,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "network_regions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "network_regions_name_check" CHECK (length(btrim("name")) > 0),
    CONSTRAINT "network_regions_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id")
);
CREATE UNIQUE INDEX "network_regions_account_id_id_key" ON "network_regions"("account_id", "id");
CREATE INDEX "network_regions_account_id_idx" ON "network_regions"("account_id");
CREATE INDEX "network_regions_parent_id_idx" ON "network_regions"("parent_id");
ALTER TABLE "network_regions" ADD CONSTRAINT "network_regions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "network_regions" ADD CONSTRAINT "network_regions_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "network_regions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "network_regions" ADD CONSTRAINT "network_regions_manager_fkey" FOREIGN KEY ("manager_membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Şube formatı (cadde, AVM, kiosk, bulut mutfak ...).
CREATE TABLE "branch_formats" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(300),
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_formats_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_formats_name_check" CHECK (length(btrim("name")) > 0)
);
CREATE INDEX "branch_formats_account_id_idx" ON "branch_formats"("account_id");
ALTER TABLE "branch_formats" ADD CONSTRAINT "branch_formats_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Şube profili: bölge, format, yaşam döngüsü durumu ve künye bilgileri.
CREATE TABLE "branch_profiles" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "region_id" UUID,
    "format_id" UUID,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "status_since" DATE,
    "opened_on" DATE,
    "area_m2" INTEGER,
    "seats" INTEGER,
    "phone" VARCHAR(40),
    "manager_membership_id" UUID,
    "note" VARCHAR(1000),
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_profiles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_profiles_status_check" CHECK ("status" IN ('PLANNED', 'OPENING', 'ACTIVE', 'RENOVATION', 'TEMP_CLOSED', 'CLOSED')),
    CONSTRAINT "branch_profiles_area_check" CHECK ("area_m2" IS NULL OR ("area_m2" > 0 AND "area_m2" <= 100000)),
    CONSTRAINT "branch_profiles_seats_check" CHECK ("seats" IS NULL OR ("seats" >= 0 AND "seats" <= 10000))
);
CREATE UNIQUE INDEX "branch_profiles_branch_id_key" ON "branch_profiles"("branch_id");
CREATE INDEX "branch_profiles_account_id_idx" ON "branch_profiles"("account_id");
CREATE INDEX "branch_profiles_region_id_idx" ON "branch_profiles"("region_id");
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_region_id_fkey" FOREIGN KEY ("region_id") REFERENCES "network_regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_format_id_fkey" FOREIGN KEY ("format_id") REFERENCES "branch_formats"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_manager_fkey" FOREIGN KEY ("manager_membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Durum geçmişi: her durum değişikliği bir satır (geçerlilik günü ve neden).
CREATE TABLE "branch_status_changes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "from_status" VARCHAR(20),
    "to_status" VARCHAR(20) NOT NULL,
    "effective_on" DATE NOT NULL,
    "reason" VARCHAR(500),
    "changed_by_id" UUID,
    "changed_by_name" VARCHAR(160),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_status_changes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_status_changes_to_check" CHECK ("to_status" IN ('PLANNED', 'OPENING', 'ACTIVE', 'RENOVATION', 'TEMP_CLOSED', 'CLOSED'))
);
CREATE INDEX "branch_status_changes_account_id_idx" ON "branch_status_changes"("account_id");
CREATE INDEX "branch_status_changes_branch_id_idx" ON "branch_status_changes"("branch_id", "effective_on");
ALTER TABLE "branch_status_changes" ADD CONSTRAINT "branch_status_changes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_status_changes" ADD CONSTRAINT "branch_status_changes_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Açılış projesi ve aşamalı kontrol listesi.
CREATE TABLE "store_opening_projects" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "target_on" DATE,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "owner_membership_id" UUID,
    "note" VARCHAR(1000),
    "created_by_id" UUID,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_opening_projects_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "store_opening_projects_status_check" CHECK ("status" IN ('ACTIVE', 'DONE', 'CANCELLED')),
    CONSTRAINT "store_opening_projects_name_check" CHECK (length(btrim("name")) > 0)
);
CREATE INDEX "store_opening_projects_account_id_idx" ON "store_opening_projects"("account_id");
CREATE INDEX "store_opening_projects_branch_id_idx" ON "store_opening_projects"("branch_id");
ALTER TABLE "store_opening_projects" ADD CONSTRAINT "store_opening_projects_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_opening_projects" ADD CONSTRAINT "store_opening_projects_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_opening_projects" ADD CONSTRAINT "store_opening_projects_owner_fkey" FOREIGN KEY ("owner_membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "store_opening_steps" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "phase" VARCHAR(60) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "assignee_membership_id" UUID,
    "due_on" DATE,
    "done_at" TIMESTAMP(3),
    "done_by_id" UUID,
    "task_id" UUID,
    "note" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_opening_steps_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "store_opening_steps_title_check" CHECK (length(btrim("title")) > 0)
);
CREATE INDEX "store_opening_steps_account_id_idx" ON "store_opening_steps"("account_id");
CREATE INDEX "store_opening_steps_project_id_idx" ON "store_opening_steps"("project_id", "position");
ALTER TABLE "store_opening_steps" ADD CONSTRAINT "store_opening_steps_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_opening_steps" ADD CONSTRAINT "store_opening_steps_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "store_opening_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_opening_steps" ADD CONSTRAINT "store_opening_steps_assignee_fkey" FOREIGN KEY ("assignee_membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "store_opening_steps" ADD CONSTRAINT "store_opening_steps_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Şube belgeleri (ruhsat, kira, sigorta ...): son geçerlilik ve hatırlatma.
CREATE TABLE "branch_documents" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "number" VARCHAR(80),
    "issued_on" DATE,
    "expires_on" DATE,
    "warn_days" INTEGER NOT NULL DEFAULT 30,
    "note" VARCHAR(500),
    "file_key" TEXT,
    "file_name" VARCHAR(200),
    "file_mime" VARCHAR(60),
    "file_size" INTEGER,
    "warn_notified_for" DATE,
    "expired_notified_for" DATE,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_documents_title_check" CHECK (length(btrim("title")) > 0),
    CONSTRAINT "branch_documents_warn_check" CHECK ("warn_days" >= 0 AND "warn_days" <= 365),
    CONSTRAINT "branch_documents_dates_check" CHECK ("issued_on" IS NULL OR "expires_on" IS NULL OR "expires_on" >= "issued_on")
);
CREATE INDEX "branch_documents_account_id_idx" ON "branch_documents"("account_id");
CREATE INDEX "branch_documents_branch_id_idx" ON "branch_documents"("branch_id", "kind");
CREATE INDEX "branch_documents_expires_on_idx" ON "branch_documents"("expires_on");
ALTER TABLE "branch_documents" ADD CONSTRAINT "branch_documents_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_documents" ADD CONSTRAINT "branch_documents_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ürün lansmanı ve şube hazırlığı.
CREATE TABLE "product_launches" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(1000),
    "item_id" UUID,
    "launch_on" DATE NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PLANNED',
    "checklist" JSONB NOT NULL DEFAULT '[]',
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_launches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_launches_status_check" CHECK ("status" IN ('PLANNED', 'LIVE', 'CANCELLED')),
    CONSTRAINT "product_launches_name_check" CHECK (length(btrim("name")) > 0)
);
CREATE INDEX "product_launches_account_id_idx" ON "product_launches"("account_id");
ALTER TABLE "product_launches" ADD CONSTRAINT "product_launches_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_launches" ADD CONSTRAINT "product_launches_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "pos_menu_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "product_launch_branches" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "launch_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "checks" JSONB NOT NULL DEFAULT '{}',
    "ready_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_launch_branches_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "product_launch_branches_launch_id_branch_id_key" ON "product_launch_branches"("launch_id", "branch_id");
CREATE INDEX "product_launch_branches_account_id_idx" ON "product_launch_branches"("account_id");
ALTER TABLE "product_launch_branches" ADD CONSTRAINT "product_launch_branches_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_launch_branches" ADD CONSTRAINT "product_launch_branches_launch_id_fkey" FOREIGN KEY ("launch_id") REFERENCES "product_launches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_launch_branches" ADD CONSTRAINT "product_launch_branches_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Çok şubeye tek seferde dağıtılan görev: görevler tasks.group_id = id ile bağlanır.
CREATE TABLE "network_task_dispatches" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "target_label" VARCHAR(300) NOT NULL,
    "branch_count" INTEGER NOT NULL,
    "due_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" VARCHAR(160),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "network_task_dispatches_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "network_task_dispatches_account_id_idx" ON "network_task_dispatches"("account_id", "created_at");
ALTER TABLE "network_task_dispatches" ADD CONSTRAINT "network_task_dispatches_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Satır düzeyi güvenlik.
ALTER TABLE "network_regions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "network_regions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "network_regions" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "branch_formats" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_formats" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_formats" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "branch_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_profiles" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_profiles" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "branch_status_changes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_status_changes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_status_changes" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "store_opening_projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "store_opening_projects" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "store_opening_projects" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "store_opening_steps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "store_opening_steps" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "store_opening_steps" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "branch_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_documents" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "product_launches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_launches" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "product_launches" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "product_launch_branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_launch_branches" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "product_launch_branches" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "network_task_dispatches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "network_task_dispatches" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "network_task_dispatches" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Belge bitiş uyarısı zamanlayıcısı: bitiş tarihli şube belgesi olan,
-- kullanılabilir durumdaki hesaplar (bkz. personnel_document_account_ids).
CREATE FUNCTION branch_document_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT d."account_id" FROM "branch_documents" d
    JOIN "accounts" a ON a."id" = d."account_id"
    WHERE d."expires_on" IS NOT NULL AND a."status" IN ('TRIAL', 'ACTIVE')
  $$;
REVOKE ALL ON FUNCTION branch_document_account_ids() FROM PUBLIC;
