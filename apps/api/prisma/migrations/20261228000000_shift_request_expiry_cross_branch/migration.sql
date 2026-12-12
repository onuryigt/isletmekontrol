-- 24. aşama: vardiya taleplerinin kendiliğinden kapanması ve şubeler arası takas/devir.
-- AlterEnum
ALTER TYPE "ShiftRequestStatus" ADD VALUE 'EXPIRED';

-- AlterTable
ALTER TABLE "shift_change_requests"
  ADD COLUMN "target_branch_id" UUID,
  ADD COLUMN "source_approved_by_id" UUID,
  ADD COLUMN "source_approved_at" TIMESTAMP(3),
  ADD COLUMN "target_approved_by_id" UUID,
  ADD COLUMN "target_approved_at" TIMESTAMP(3),
  ADD COLUMN "expired_reason" TEXT;

-- CreateIndex
CREATE INDEX "shift_change_requests_target_branch_id_status_idx" ON "shift_change_requests"("target_branch_id", "status");

-- CreateIndex
CREATE INDEX "shift_change_requests_status_created_at_idx" ON "shift_change_requests"("status", "created_at");

-- AddForeignKey
ALTER TABLE "shift_change_requests" ADD CONSTRAINT "shift_change_requests_account_id_target_branch_id_fkey" FOREIGN KEY ("account_id", "target_branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Zamanlayıcı için: açık vardiya talebi olan hesaplar. Satır düzeyi güvenlik
-- hesap bağlamı ister; bu işlev yalnızca hesap kimliklerini verir, iş her
-- hesabın kendi bağlamında yapılır.
CREATE FUNCTION shift_request_open_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT "account_id" FROM "shift_change_requests"
    WHERE "status" IN ('PENDING_PEER', 'PENDING')
  $$;
REVOKE ALL ON FUNCTION shift_request_open_account_ids() FROM PUBLIC;
