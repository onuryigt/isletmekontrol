-- Hesabın işletme türü: tek işletme (SINGLE), çok şubeli (MULTI_BRANCH) ya da
-- franchise (FRANCHISE). Panel menüsü buna göre çizilir; franchise uçları
-- yalnız FRANCHISE hesapta açıktır.
--
-- Yıkıcı değildir: yalnız tür ve sütun eklenir, mevcut hesaplar doldurulur.
-- Geri almak için: DROP FUNCTION platform_account_models(uuid[]);
--   ALTER TABLE "accounts" DROP COLUMN "business_model"; DROP TYPE "AccountBusinessModel";
CREATE TYPE "AccountBusinessModel" AS ENUM ('SINGLE', 'MULTI_BRANCH', 'FRANCHISE');

ALTER TABLE "accounts" ADD COLUMN "business_model" "AccountBusinessModel" NOT NULL DEFAULT 'SINGLE';

-- Doldurma: birden fazla etkin şubesi olan hesap çok şubeli; franchise kuralı
-- ya da talebi olan hesap franchise (bugün kullananın ekranı kaybolmasın).
-- Tablolar hesap kapsamıyla korunduğu için doldurma süresince zorunlu satır
-- güvenliği kaldırılır ve hemen geri konur (aynı işlem içinde).
ALTER TABLE "accounts" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "branches" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE franchise_module_rules NO FORCE ROW LEVEL SECURITY;
ALTER TABLE franchise_module_requests NO FORCE ROW LEVEL SECURITY;

UPDATE "accounts" a SET "business_model" = 'MULTI_BRANCH'
  WHERE (SELECT count(*) FROM "branches" b WHERE b."account_id" = a."id" AND b."archived_at" IS NULL) > 1;

UPDATE "accounts" a SET "business_model" = 'FRANCHISE'
  WHERE EXISTS (SELECT 1 FROM franchise_module_rules r WHERE r.account_id = a."id")
     OR EXISTS (SELECT 1 FROM franchise_module_requests q WHERE q.account_id = a."id");

ALTER TABLE "accounts" FORCE ROW LEVEL SECURITY;
ALTER TABLE "branches" FORCE ROW LEVEL SECURITY;
ALTER TABLE franchise_module_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE franchise_module_requests FORCE ROW LEVEL SECURITY;

-- Platform hesap listesinde tür etiketi: yalnız platform yöneticisi, verilen
-- hesapların türünü okur (liste işlevi gibi tanımlayıcı haklarıyla).
CREATE FUNCTION platform_account_models(ids uuid[])
  RETURNS TABLE (id uuid, business_model text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY SELECT a."id", a."business_model"::text FROM "accounts" a WHERE a."id" = ANY(ids);
  END
  $$;
REVOKE ALL ON FUNCTION platform_account_models(uuid[]) FROM PUBLIC;
