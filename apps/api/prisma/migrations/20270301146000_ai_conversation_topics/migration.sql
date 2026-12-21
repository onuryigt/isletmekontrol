-- s-ai: asistan konuşmalarında konu sekmesi ve arşiv.
ALTER TABLE "ai_conversations" ADD COLUMN "topic" VARCHAR(16) NOT NULL DEFAULT 'GENERAL';
ALTER TABLE "ai_conversations" ADD COLUMN "archived_at" TIMESTAMP(3);
