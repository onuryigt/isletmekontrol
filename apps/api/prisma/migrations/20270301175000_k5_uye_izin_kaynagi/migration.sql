-- k5-kapanis: üyenin iletişim iznini kendisi verebilmesi için iznin kaynağı.
-- PANEL: işletme panelden girdi; MEMBER: üye /uye kart ekranından verdi. İzin yoksa boş.
-- Var olan izinler panelden girildiği için PANEL sayılır.
ALTER TABLE "loyalty_members" ADD COLUMN "contact_consent_source" TEXT;
UPDATE "loyalty_members" SET "contact_consent_source" = 'PANEL' WHERE "contact_consent_at" IS NOT NULL;
