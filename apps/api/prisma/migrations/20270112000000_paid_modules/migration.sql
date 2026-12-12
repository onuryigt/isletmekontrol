-- Modüller ücretli: abonelik satın alınan modülleri, ödeme kapsadığı
-- modülleri tutar. Aboneliği olan hesapta yalnızca satın alınan modül
-- çalışır; aboneliği olmayan hesap (deneme) hepsini deneyebilir.
ALTER TABLE "subscriptions" ADD COLUMN "modules" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "subscriptions" ADD COLUMN "next_modules" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "subscriptions" ADD COLUMN "next_modules_set" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "payments" ADD COLUMN "modules" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Bu aşamadan önce abone olmuş hesaplar açık modüllerini kaybetmesin:
-- o an açık olan modüller satın alınmış sayılır.
UPDATE "subscriptions" s
SET "modules" = ARRAY(
  SELECT m."module" FROM "account_modules" m
  WHERE m."account_id" = s."account_id" AND m."enabled"
  ORDER BY m."module"
);
