-- 45. aşama: belge ve sözleşme onayı (okundu onayı): belge, sürüm, hedef kitle,
-- onay kaydı, soru/itiraz, kişi başına işaretler.
-- CreateEnum
CREATE TYPE "AckDocumentStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AckResponseKind" AS ENUM ('QUESTION', 'REJECTION');

-- CreateEnum
CREATE TYPE "AckMarkKind" AS ENUM ('ASSIGNED', 'OVERDUE', 'OVERDUE_SUMMARY', 'OPENED');

-- CreateTable
CREATE TABLE "ack_document_types" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ack_document_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ack_documents" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "type_code" TEXT,
    "type_id" UUID,
    "status" "AckDocumentStatus" NOT NULL DEFAULT 'DRAFT',
    "requires_confirmation" BOOLEAN NOT NULL DEFAULT true,
    "due_date" DATE,
    "late_joiner_days" INTEGER NOT NULL DEFAULT 7,
    "reconfirm_on_new_version" BOOLEAN NOT NULL DEFAULT true,
    "audience_all" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "published_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "archived_by_name" TEXT,
    "last_reminder_at" TIMESTAMP(3),
    "reminder_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ack_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ack_document_audiences" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "business_id" UUID,
    "branch_id" UUID,
    "role_id" UUID,
    "membership_id" UUID,

    CONSTRAINT "ack_document_audiences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ack_document_versions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "file_key" TEXT,
    "file_name" TEXT,
    "file_mime" TEXT,
    "file_size" INTEGER,
    "file_sha256" TEXT,
    "content_hash" TEXT,
    "requires_reconfirm" BOOLEAN NOT NULL DEFAULT true,
    "change_note" TEXT,
    "published_at" TIMESTAMP(3),
    "published_by_id" UUID,
    "published_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ack_document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ack_document_confirmations" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "membership_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "person_name" TEXT NOT NULL,
    "statement" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'PASSWORD',
    "opened_at" TIMESTAMP(3),
    "confirmed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "ack_document_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ack_document_responses" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "membership_id" UUID NOT NULL,
    "person_name" TEXT NOT NULL,
    "kind" "AckResponseKind" NOT NULL,
    "note" TEXT NOT NULL,
    "answer" TEXT,
    "answered_at" TIMESTAMP(3),
    "answered_by_id" UUID,
    "answered_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ack_document_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ack_document_marks" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "kind" "AckMarkKind" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ack_document_marks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ack_document_types_account_id_idx" ON "ack_document_types"("account_id");
CREATE UNIQUE INDEX "ack_document_types_account_id_id_key" ON "ack_document_types"("account_id", "id");

CREATE INDEX "ack_documents_account_id_idx" ON "ack_documents"("account_id");
CREATE INDEX "ack_documents_account_id_status_idx" ON "ack_documents"("account_id", "status");
CREATE UNIQUE INDEX "ack_documents_account_id_id_key" ON "ack_documents"("account_id", "id");

CREATE INDEX "ack_document_audiences_account_id_idx" ON "ack_document_audiences"("account_id");
CREATE INDEX "ack_document_audiences_document_id_idx" ON "ack_document_audiences"("document_id");

CREATE INDEX "ack_document_versions_account_id_idx" ON "ack_document_versions"("account_id");
CREATE UNIQUE INDEX "ack_document_versions_account_id_id_key" ON "ack_document_versions"("account_id", "id");
CREATE UNIQUE INDEX "ack_document_versions_document_id_number_key" ON "ack_document_versions"("document_id", "number");

CREATE INDEX "ack_document_confirmations_account_id_idx" ON "ack_document_confirmations"("account_id");
CREATE INDEX "ack_document_confirmations_document_id_idx" ON "ack_document_confirmations"("document_id");
CREATE INDEX "ack_document_confirmations_membership_id_idx" ON "ack_document_confirmations"("membership_id");
CREATE UNIQUE INDEX "ack_document_confirmations_version_id_membership_id_key" ON "ack_document_confirmations"("version_id", "membership_id");

CREATE INDEX "ack_document_responses_account_id_idx" ON "ack_document_responses"("account_id");
CREATE INDEX "ack_document_responses_document_id_idx" ON "ack_document_responses"("document_id");
CREATE INDEX "ack_document_responses_membership_id_idx" ON "ack_document_responses"("membership_id");

CREATE INDEX "ack_document_marks_account_id_idx" ON "ack_document_marks"("account_id");
CREATE INDEX "ack_document_marks_document_id_idx" ON "ack_document_marks"("document_id");
CREATE UNIQUE INDEX "ack_document_marks_version_id_membership_id_kind_key" ON "ack_document_marks"("version_id", "membership_id", "kind");

-- AddForeignKey
ALTER TABLE "ack_document_types" ADD CONSTRAINT "ack_document_types_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ack_documents" ADD CONSTRAINT "ack_documents_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_documents" ADD CONSTRAINT "ack_documents_account_id_type_id_fkey" FOREIGN KEY ("account_id", "type_id") REFERENCES "ack_document_types"("account_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "ack_document_audiences" ADD CONSTRAINT "ack_document_audiences_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_audiences" ADD CONSTRAINT "ack_document_audiences_account_id_document_id_fkey" FOREIGN KEY ("account_id", "document_id") REFERENCES "ack_documents"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_audiences" ADD CONSTRAINT "ack_document_audiences_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_audiences" ADD CONSTRAINT "ack_document_audiences_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_audiences" ADD CONSTRAINT "ack_document_audiences_account_id_role_id_fkey" FOREIGN KEY ("account_id", "role_id") REFERENCES "roles"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_audiences" ADD CONSTRAINT "ack_document_audiences_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ack_document_versions" ADD CONSTRAINT "ack_document_versions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_versions" ADD CONSTRAINT "ack_document_versions_account_id_document_id_fkey" FOREIGN KEY ("account_id", "document_id") REFERENCES "ack_documents"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ack_document_confirmations" ADD CONSTRAINT "ack_document_confirmations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_confirmations" ADD CONSTRAINT "ack_document_confirmations_account_id_document_id_fkey" FOREIGN KEY ("account_id", "document_id") REFERENCES "ack_documents"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_confirmations" ADD CONSTRAINT "ack_document_confirmations_account_id_version_id_fkey" FOREIGN KEY ("account_id", "version_id") REFERENCES "ack_document_versions"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_confirmations" ADD CONSTRAINT "ack_document_confirmations_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ack_document_responses" ADD CONSTRAINT "ack_document_responses_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_responses" ADD CONSTRAINT "ack_document_responses_account_id_document_id_fkey" FOREIGN KEY ("account_id", "document_id") REFERENCES "ack_documents"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_responses" ADD CONSTRAINT "ack_document_responses_account_id_version_id_fkey" FOREIGN KEY ("account_id", "version_id") REFERENCES "ack_document_versions"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_responses" ADD CONSTRAINT "ack_document_responses_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ack_document_marks" ADD CONSTRAINT "ack_document_marks_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_marks" ADD CONSTRAINT "ack_document_marks_account_id_document_id_fkey" FOREIGN KEY ("account_id", "document_id") REFERENCES "ack_documents"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_marks" ADD CONSTRAINT "ack_document_marks_account_id_version_id_fkey" FOREIGN KEY ("account_id", "version_id") REFERENCES "ack_document_versions"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ack_document_marks" ADD CONSTRAINT "ack_document_marks_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Değer kuralları.
-- Hedef kitle satırında tam olarak bir alan dolu olur.
ALTER TABLE "ack_document_audiences" ADD CONSTRAINT "ack_document_audiences_one_target_check"
  CHECK (num_nonnulls("business_id", "branch_id", "role_id", "membership_id") = 1);
ALTER TABLE "ack_documents" ADD CONSTRAINT "ack_documents_values_check"
  CHECK ("late_joiner_days" BETWEEN 0 AND 90 AND "reminder_count" >= 0
     AND NOT ("type_code" IS NOT NULL AND "type_id" IS NOT NULL));
ALTER TABLE "ack_document_versions" ADD CONSTRAINT "ack_document_versions_values_check"
  CHECK ("number" >= 1
     -- Yayınlanan sürümün içerik özeti vardır.
     AND ("published_at" IS NULL OR "content_hash" IS NOT NULL)
     -- Dosya alanları ya hep dolu ya hep boş.
     AND num_nonnulls("file_key", "file_name", "file_mime", "file_size", "file_sha256") IN (0, 5));
-- Belge başına en fazla bir hazırlanan (yayınlanmamış) sürüm.
CREATE UNIQUE INDEX "ack_document_versions_one_draft_key" ON "ack_document_versions"("document_id") WHERE "published_at" IS NULL;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "ack_document_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ack_document_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ack_document_types"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ack_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ack_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ack_documents"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ack_document_audiences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ack_document_audiences" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ack_document_audiences"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ack_document_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ack_document_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ack_document_versions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ack_document_confirmations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ack_document_confirmations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ack_document_confirmations"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ack_document_responses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ack_document_responses" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ack_document_responses"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ack_document_marks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ack_document_marks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ack_document_marks"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Zamanlanmış iş: yayında belgesi olan, yazılabilir hesaplar.
-- (Zamanlayıcı hesap bağlamı olmadan çalışır; satır düzeyi güvenlik başka
-- yolla hesap listesi vermez. Yalnızca hesap kimliği döner.)
CREATE FUNCTION ack_document_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT d."account_id" FROM "ack_documents" d
    JOIN "accounts" a ON a."id" = d."account_id"
    WHERE d."status" = 'PUBLISHED' AND a."status" IN ('TRIAL', 'ACTIVE')
  $$;
REVOKE ALL ON FUNCTION ack_document_account_ids() FROM PUBLIC;

-- Yeni izinler mevcut rollere (bkz. 20261217000000_sales): sahip ve şablondan
-- gelen yönetici rolleri kendi kapsamlarında alır. Personelin kendi belgelerini
-- görmesi ve onaylaması izin istemez.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'DOC_ACK_MANAGE', 'ACCOUNT'),
  ('OWNER', 'DOC_ACK_VIEW', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'DOC_ACK_MANAGE', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'DOC_ACK_VIEW', 'BUSINESS'),
  ('BRANCH_MANAGER', 'DOC_ACK_MANAGE', 'BRANCH'),
  ('BRANCH_MANAGER', 'DOC_ACK_VIEW', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
