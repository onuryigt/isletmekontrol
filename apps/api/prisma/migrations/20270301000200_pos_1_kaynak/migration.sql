-- POS-1: şube başına tek satış ekranı kaynağı. Yeni enum değeri ayrı
-- işlemde eklendiği için bu dizin ayrı migration'dadır.
CREATE UNIQUE INDEX "sales_sources_pos_branch" ON "sales_sources"("branch_id") WHERE "kind" = 'POS' AND "archived_at" IS NULL;
