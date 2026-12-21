-- Satış ekranı izinlerinin ayrıntılandırılması (Kardo POS eylem izinleriyle eşleme).
-- Adisyon iptali POS_VOID'den ayrılıp POS_TICKET_CANCEL oldu; hesap fişini yeniden
-- yazdırmak POS_REPRINT istiyor. Mevcut roller davranış değiştirmesin diye:
-- POS_VOID olan role aynı kapsamla POS_TICKET_CANCEL, POS_SELL olan role POS_REPRINT verilir.
-- İşletme sonradan rolden kaldırabilir.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), rp."account_id", rp."role_id", 'POS_TICKET_CANCEL', rp."scope"
FROM "role_permissions" rp
WHERE rp."permission" = 'POS_VOID'
ON CONFLICT ("role_id", "permission") DO NOTHING;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), rp."account_id", rp."role_id", 'POS_REPRINT', rp."scope"
FROM "role_permissions" rp
WHERE rp."permission" = 'POS_SELL'
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;

-- Kişiye özel POS_VOID istisnası (verme ya da alma) adisyon iptaline de aynen uygulanır.
ALTER TABLE "member_permission_overrides" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "member_permission_overrides" ("id", "account_id", "membership_id", "permission", "effect", "scope", "expires_at", "note", "created_by_id", "created_by_name", "created_at", "updated_at")
SELECT gen_random_uuid(), o."account_id", o."membership_id", 'POS_TICKET_CANCEL', o."effect", o."scope", o."expires_at", o."note", o."created_by_id", o."created_by_name", now(), now()
FROM "member_permission_overrides" o
WHERE o."permission" = 'POS_VOID'
ON CONFLICT ("membership_id", "permission") DO NOTHING;
ALTER TABLE "member_permission_overrides" FORCE ROW LEVEL SECURITY;
