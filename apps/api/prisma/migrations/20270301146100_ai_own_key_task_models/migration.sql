-- Kendi anahtarda görev başına model (asistan, fatura okuma, vardiya açıklaması).
ALTER TABLE "ai_own_keys" ADD COLUMN "task_models" JSONB NOT NULL DEFAULT '{}';
