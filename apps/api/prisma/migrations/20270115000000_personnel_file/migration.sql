-- 39. aşama: personel kartı ve özlük dosyası (işe giriş/çıkış, özlük bilgileri,
-- uyarı-ikaz-teşekkür kayıtları, belge türleri ve belgeler, onay bekleyen değişiklikler).
-- CreateEnum
CREATE TYPE "DepartureReason" AS ENUM ('RESIGNED', 'DISMISSED', 'CONTRACT_END', 'MUTUAL', 'RETIRED', 'OTHER');

-- CreateEnum
CREATE TYPE "MemberRecordKind" AS ENUM ('NOTE', 'WARNING', 'REPRIMAND', 'COMMENDATION');

-- CreateEnum
CREATE TYPE "ProfileChangeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProfileChangeSource" AS ENUM ('INVITATION', 'SELF');

-- AlterTable
ALTER TABLE "memberships" ADD COLUMN     "departed_at" TIMESTAMP(3),
ADD COLUMN     "departed_by_id" UUID,
ADD COLUMN     "hired_on" DATE,
ADD COLUMN     "leave_note" TEXT,
ADD COLUMN     "leave_reason" "DepartureReason",
ADD COLUMN     "left_on" DATE,
ADD COLUMN     "shift_enabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "member_profiles" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "photo_key" TEXT,
    "photo_mime" TEXT,
    "birth_date" DATE,
    "nationality" TEXT,
    "national_id_enc" TEXT,
    "gender" TEXT,
    "marital_status" TEXT,
    "child_count" INTEGER,
    "education_status" TEXT,
    "education_level" TEXT,
    "last_school" TEXT,
    "address_line" TEXT,
    "country" TEXT,
    "city" TEXT,
    "district" TEXT,
    "postal_code" TEXT,
    "home_phone" TEXT,
    "salary_day" INTEGER,
    "bank_name" TEXT,
    "bank_account_type" TEXT,
    "account_number_enc" TEXT,
    "iban_enc" TEXT,
    "emergency_name" TEXT,
    "emergency_phone" TEXT,
    "emergency_relation" TEXT,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "member_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_records" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "kind" "MemberRecordKind" NOT NULL,
    "occurred_on" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "visible_to_member" BOOLEAN NOT NULL DEFAULT false,
    "seen_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "member_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "personnel_document_types" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "has_expiry" BOOLEAN NOT NULL DEFAULT true,
    "warn_days" INTEGER NOT NULL DEFAULT 30,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "personnel_document_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_documents" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "number" TEXT,
    "issued_on" DATE,
    "expires_on" DATE,
    "note" TEXT,
    "file_key" TEXT,
    "file_name" TEXT,
    "file_mime" TEXT,
    "file_size" INTEGER,
    "warn_notified_for" DATE,
    "expired_notified_for" DATE,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "member_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_profile_changes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "source" "ProfileChangeSource" NOT NULL DEFAULT 'SELF',
    "status" "ProfileChangeStatus" NOT NULL DEFAULT 'PENDING',
    "changes" JSONB NOT NULL DEFAULT '{}',
    "fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "applied_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sensitive_enc" TEXT,
    "sensitive_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "note" TEXT,
    "decided_by_id" UUID,
    "decided_by_name" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "member_profile_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "member_profiles_membership_id_key" ON "member_profiles"("membership_id");

-- CreateIndex
CREATE INDEX "member_profiles_account_id_idx" ON "member_profiles"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_profiles_account_id_membership_id_key" ON "member_profiles"("account_id", "membership_id");

-- CreateIndex
CREATE INDEX "member_records_account_id_idx" ON "member_records"("account_id");

-- CreateIndex
CREATE INDEX "member_records_membership_id_occurred_on_idx" ON "member_records"("membership_id", "occurred_on");

-- CreateIndex
CREATE INDEX "personnel_document_types_account_id_idx" ON "personnel_document_types"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "personnel_document_types_account_id_id_key" ON "personnel_document_types"("account_id", "id");

-- CreateIndex
CREATE INDEX "member_documents_account_id_idx" ON "member_documents"("account_id");

-- CreateIndex
CREATE INDEX "member_documents_membership_id_idx" ON "member_documents"("membership_id");

-- CreateIndex
CREATE INDEX "member_documents_expires_on_idx" ON "member_documents"("expires_on");

-- CreateIndex
CREATE INDEX "member_profile_changes_account_id_idx" ON "member_profile_changes"("account_id");

-- CreateIndex
CREATE INDEX "member_profile_changes_membership_id_status_idx" ON "member_profile_changes"("membership_id", "status");

-- AddForeignKey
ALTER TABLE "member_profiles" ADD CONSTRAINT "member_profiles_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_profiles" ADD CONSTRAINT "member_profiles_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_records" ADD CONSTRAINT "member_records_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_records" ADD CONSTRAINT "member_records_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "personnel_document_types" ADD CONSTRAINT "personnel_document_types_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_documents" ADD CONSTRAINT "member_documents_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_documents" ADD CONSTRAINT "member_documents_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_documents" ADD CONSTRAINT "member_documents_account_id_type_id_fkey" FOREIGN KEY ("account_id", "type_id") REFERENCES "personnel_document_types"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_profile_changes" ADD CONSTRAINT "member_profile_changes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_profile_changes" ADD CONSTRAINT "member_profile_changes_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;




-- Bir kişinin aynı anda tek bekleyen değişiklik talebi olur.
CREATE UNIQUE INDEX "member_profile_changes_one_pending_key" ON "member_profile_changes"("membership_id") WHERE "status" = 'PENDING';

-- Değer kuralları.
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_departure_check"
  CHECK (("left_on" IS NULL AND "leave_reason" IS NULL) OR ("left_on" IS NOT NULL AND "leave_reason" IS NOT NULL AND "status" = 'DISABLED'));
ALTER TABLE "member_profiles" ADD CONSTRAINT "member_profiles_values_check"
  CHECK (("salary_day" IS NULL OR "salary_day" BETWEEN 1 AND 31)
     AND ("child_count" IS NULL OR "child_count" BETWEEN 0 AND 20));
ALTER TABLE "personnel_document_types" ADD CONSTRAINT "personnel_document_types_warn_days_check"
  CHECK ("warn_days" BETWEEN 0 AND 365);
ALTER TABLE "member_documents" ADD CONSTRAINT "member_documents_dates_check"
  CHECK ("issued_on" IS NULL OR "expires_on" IS NULL OR "expires_on" >= "issued_on");

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "member_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_profiles" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "member_profiles"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "member_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_records" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "member_records"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "personnel_document_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "personnel_document_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "personnel_document_types"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "member_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "member_documents"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "member_profile_changes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_profile_changes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "member_profile_changes"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Belge bitiş uyarısı zamanlayıcısı: bitiş tarihi olan belgesi bulunan,
-- kullanılabilir durumdaki hesaplar (bkz. task_recurrence_account_ids).
CREATE FUNCTION personnel_document_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT d."account_id" FROM "member_documents" d
    JOIN "accounts" a ON a."id" = d."account_id"
    WHERE d."expires_on" IS NOT NULL AND a."status" IN ('TRIAL', 'ACTIVE')
  $$;
REVOKE ALL ON FUNCTION personnel_document_account_ids() FROM PUBLIC;

-- Yeni izinler mevcut rollere (bkz. 20270103000000_blind_count): sahip her
-- şeyi alır; işletme yöneticisi ve şube müdürü özlük dosyasını kendi
-- kapsamında görür ve yönetir. Kimlik numarası ve banka bilgilerini açık
-- görme izni (PERSONNEL_SENSITIVE) hazır rollerde yalnızca hesap sahibindedir.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'PERSONNEL_VIEW', 'ACCOUNT'),
  ('OWNER', 'PERSONNEL_MANAGE', 'ACCOUNT'),
  ('OWNER', 'PERSONNEL_SENSITIVE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'PERSONNEL_VIEW', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'PERSONNEL_MANAGE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'PERSONNEL_VIEW', 'BRANCH'),
  ('BRANCH_MANAGER', 'PERSONNEL_MANAGE', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
