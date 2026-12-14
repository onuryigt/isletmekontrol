-- POS-4b: onay kuralının şube başına ayarı, onay geçmişi için karar süresi ve
-- 7.4/Y-3 hazırlığı (kanal, anlık görüntü, uygulama durumu).

-- Şube kuralı: boş = işletme geneli. Şube kuralı o işlem için işletme kuralını ezer.
ALTER TABLE "pos_approval_rules" ADD COLUMN "branch_id" UUID;
DROP INDEX "pos_approval_rules_business_id_action_key";
CREATE UNIQUE INDEX "pos_approval_rules_business_action_key" ON "pos_approval_rules"("business_id", "action") WHERE "branch_id" IS NULL;
CREATE UNIQUE INDEX "pos_approval_rules_branch_action_key" ON "pos_approval_rules"("business_id", "branch_id", "action") WHERE "branch_id" IS NOT NULL;
CREATE INDEX "pos_approval_rules_business_id_action_idx" ON "pos_approval_rules"("business_id", "action");
ALTER TABLE "pos_approval_rules" ADD CONSTRAINT "pos_approval_rules_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Onay kaydı: istek anı ve karar süresi; kanal, anlık görüntü, uygulama durumu.
-- Değiştirilemezlik tetikleyicisi (pos_approvals_immutable) satırın tamamına uygulanır; yeni alanlar da kapsanır.
ALTER TABLE "pos_approvals"
  ADD COLUMN "requested_at" TIMESTAMP(3),
  ADD COLUMN "decision_ms" INTEGER,
  ADD COLUMN "decided_via" TEXT,
  ADD COLUMN "snapshot" JSONB,
  ADD COLUMN "apply_status" TEXT;
CREATE INDEX "pos_approvals_business_id_created_at_idx" ON "pos_approvals"("business_id", "created_at");
