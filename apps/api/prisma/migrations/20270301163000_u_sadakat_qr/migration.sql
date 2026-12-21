-- Üstünlük turu u-sadakat-qr.

-- (9) Hazır notun kapsamı: boş dizi tüm ürünlerde görünür demektir.
ALTER TABLE "pos_note_presets"
  ADD COLUMN "item_ids" UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN "category_ids" UUID[] NOT NULL DEFAULT '{}';

-- (18) Hareketten açılan düzeltme talebi: kaynak hareket. Aynı hareket için
-- bekleyen ya da onaylanmış ikinci bir düzeltme açılamaz.
ALTER TABLE "loyalty_adjust_requests" ADD COLUMN "source_transaction_id" UUID;
CREATE UNIQUE INDEX "loyalty_adjust_requests_source_open_key"
  ON "loyalty_adjust_requests" ("account_id", "source_transaction_id")
  WHERE "source_transaction_id" IS NOT NULL AND "status" IN ('PENDING', 'APPROVED');
