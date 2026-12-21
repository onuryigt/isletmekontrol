-- Aynı depoda gün içinde ek sayımlar yapılabilir. En fazla bir açık kart ve
-- bir bekleyen ölçüm bulunur. Önceki ölçüm işlenmeden sonraki gönderilemez.
BEGIN;
CREATE UNIQUE INDEX "stock_counts_warehouse_day_stage_key"
  ON "stock_counts" ("warehouse_id", "count_date", "status")
  WHERE "archived_at" IS NULL AND "status" IN ('OPEN', 'SUBMITTED');
DROP INDEX "stock_counts_warehouse_day_key";
COMMIT;
