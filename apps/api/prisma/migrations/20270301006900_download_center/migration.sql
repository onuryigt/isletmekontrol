-- İndirme merkezi: firma panelinden indirilen istemci sürümleri (Windows
-- kasa kurulumu, Android uygulamaları). Platform genelidir; hesaba ait
-- değildir. Dosyanın kendisi veritabanında değil, sunucu diskinde
-- (UPLOAD_DIR/platform/releases/<id>.bin) durur.
CREATE TYPE "DownloadReleaseStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'WITHDRAWN');

CREATE TABLE "download_releases" (
    "id" UUID NOT NULL,
    "product_key" VARCHAR(60) NOT NULL,
    "platform" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "summary" VARCHAR(400) NOT NULL,
    "version" VARCHAR(40) NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "required_sku" VARCHAR(60),
    "status" "DownloadReleaseStatus" NOT NULL DEFAULT 'DRAFT',
    "is_current" BOOLEAN NOT NULL DEFAULT false,
    "file_name" VARCHAR(120),
    "content_type" VARCHAR(80),
    "size_bytes" BIGINT,
    "sha256" CHAR(64),
    "published_at" TIMESTAMP(3),
    "withdrawn_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "download_releases_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "download_releases_product_key_check" CHECK ("product_key" ~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$'),
    CONSTRAINT "download_releases_platform_check" CHECK ("platform" IN ('windows', 'android', 'ios', 'linux', 'macos')),
    CONSTRAINT "download_releases_sha256_check" CHECK ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$'),
    -- Yayındaki sürümün dosyası ve özeti olmalı; güncel işareti yalnız yayındaki sürümde olur.
    CONSTRAINT "download_releases_published_file_check" CHECK ("status" <> 'PUBLISHED' OR ("sha256" IS NOT NULL AND "size_bytes" IS NOT NULL AND "file_name" IS NOT NULL AND "published_at" IS NOT NULL)),
    CONSTRAINT "download_releases_current_check" CHECK (NOT "is_current" OR "status" = 'PUBLISHED')
);

CREATE UNIQUE INDEX "download_releases_product_key_version_key" ON "download_releases"("product_key", "version");
CREATE INDEX "download_releases_status_product_key_idx" ON "download_releases"("status", "product_key");
-- Ürün başına en çok bir güncel sürüm.
CREATE UNIQUE INDEX "download_releases_one_current" ON "download_releases"("product_key") WHERE "is_current";

-- Yayındaki sürümü her oturum açmış kişi okur (modül denetimi uygulamada);
-- taslak ve geri çekilmiş sürüm yalnız platform yöneticisine görünür.
-- Yazma yalnız platform yöneticisine.
ALTER TABLE "download_releases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "download_releases" FORCE ROW LEVEL SECURITY;
CREATE POLICY published_read ON "download_releases" FOR SELECT
  USING ("status" = 'PUBLISHED' OR platform_is_admin());
CREATE POLICY admin_insert ON "download_releases" FOR INSERT WITH CHECK (platform_is_admin());
CREATE POLICY admin_update ON "download_releases" FOR UPDATE USING (platform_is_admin()) WITH CHECK (platform_is_admin());
CREATE POLICY admin_delete ON "download_releases" FOR DELETE USING (platform_is_admin());
