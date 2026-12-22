-- Ortak masa: adisyonu garsonla birlikte gören yardımcılar. Sabit varsayılan olduğu için
-- PostgreSQL tabloyu yeniden yazmaz; önceki sürüm sütunu okumaz, eklemede varsayılan geçerlidir.
ALTER TABLE "pos_tickets" ADD COLUMN "helpers" JSONB NOT NULL DEFAULT '[]';
