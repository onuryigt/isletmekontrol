-- Davet yenileme: gönderim sayısı ve son gönderim zamanı.
ALTER TABLE "invitations" ADD COLUMN "send_count" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "last_sent_at" TIMESTAMP(3);
