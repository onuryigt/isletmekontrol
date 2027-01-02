-- Dijital fişten sonradan puan alma ayarı. Kapalı başlar; eski sürüm okumaz ve yazmaz.
SET LOCAL lock_timeout = '5s';

ALTER TABLE "loyalty_programs" ADD COLUMN "receipt_claim" BOOLEAN NOT NULL DEFAULT false;
