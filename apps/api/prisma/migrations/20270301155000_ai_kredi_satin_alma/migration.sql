-- Yapay zekâ kredisi satın alma: ödeme türü, kredi hareketi türü ve ödemede paket bilgisi.
ALTER TYPE "PaymentKind" ADD VALUE IF NOT EXISTS 'AI_CREDITS';
ALTER TYPE "AiCreditKind" ADD VALUE IF NOT EXISTS 'PURCHASE';
ALTER TABLE "payments" ADD COLUMN "ai_credits" INTEGER, ADD COLUMN "ai_pack" TEXT;
