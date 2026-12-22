-- Kişi yalnız kendi adisyonlarını görsün diye yeni izin: POS_TICKETS_ALL ("bütün adisyonları gör").
-- Güncelleme günü kimsenin ekranı değişmesin: bugün satış yapabilen ya da adisyon düzeltebilen her
-- role, sahip olduğu en geniş kapsamla verilir. İşletme isterse sonradan rolden kaldırır.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), x."account_id", x."role_id", 'POS_TICKETS_ALL', x."scope"
FROM (
  SELECT DISTINCT ON (rp."role_id") rp."account_id", rp."role_id", rp."scope"
  FROM "role_permissions" rp
  WHERE rp."permission" IN ('POS_SELL', 'POS_TAKE_PAYMENT', 'POS_PAYMENT_EDIT', 'POS_PAYMENT_VOID', 'POS_VOID', 'POS_REOPEN', 'POS_REFUND')
    AND rp."scope" IN ('ACCOUNT', 'BUSINESS', 'BRANCH')
  ORDER BY rp."role_id", CASE rp."scope" WHEN 'ACCOUNT' THEN 0 WHEN 'BUSINESS' THEN 1 ELSE 2 END
) x
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;

-- Kişiye özel verilen izinler de aynı sonucu görsün: en geniş kapsam, en geç bitiş (bitişsiz olan kazanır).
-- Geri alma (REVOKE) kopyalanmaz: satış yapamayan kişiye ek kural gerekmez.
ALTER TABLE "member_permission_overrides" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "member_permission_overrides" ("id", "account_id", "membership_id", "permission", "effect", "scope", "expires_at", "note", "created_by_id", "created_by_name", "created_at", "updated_at")
SELECT gen_random_uuid(), x."account_id", x."membership_id", 'POS_TICKETS_ALL', x."effect", x."scope", x."until", x."note", x."created_by_id", x."created_by_name", now(), now()
FROM (
  SELECT DISTINCT ON (o."membership_id") o.*,
    CASE WHEN bool_or(o."expires_at" IS NULL) OVER w THEN NULL ELSE max(o."expires_at") OVER w END AS "until"
  FROM "member_permission_overrides" o
  WHERE o."effect" = 'GRANT'
    AND o."permission" IN ('POS_SELL', 'POS_TAKE_PAYMENT', 'POS_PAYMENT_EDIT', 'POS_PAYMENT_VOID', 'POS_VOID', 'POS_REOPEN', 'POS_REFUND')
    AND o."scope" IN ('ACCOUNT', 'BUSINESS', 'BRANCH')
  WINDOW w AS (PARTITION BY o."membership_id")
  ORDER BY o."membership_id", CASE o."scope" WHEN 'ACCOUNT' THEN 0 WHEN 'BUSINESS' THEN 1 ELSE 2 END
) x
ON CONFLICT ("membership_id", "permission") DO NOTHING;
ALTER TABLE "member_permission_overrides" FORCE ROW LEVEL SECURITY;
