-- 16. aşama: iyzico ile kart değiştirme (doğrulama tutarı çekilip iade edilir).
ALTER TYPE "PaymentKind" ADD VALUE 'CARD_UPDATE';
ALTER TABLE "payments" ADD COLUMN "refunded_at" TIMESTAMP(3);
