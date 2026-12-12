-- 22. aşama: vardiya değişikliği ve takas talepleri.
-- CreateEnum
CREATE TYPE "ShiftRequestType" AS ENUM ('CHANGE', 'SWAP', 'HANDOVER');

-- CreateEnum
CREATE TYPE "ShiftRequestStatus" AS ENUM ('PENDING_PEER', 'PENDING', 'APPROVED', 'REJECTED', 'DECLINED', 'CANCELLED');

-- CreateTable
CREATE TABLE "shift_change_requests" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "type" "ShiftRequestType" NOT NULL,
    "status" "ShiftRequestStatus" NOT NULL,
    "shift_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "target_membership_id" UUID,
    "target_shift_id" UUID,
    "requested_starts_at" TIMESTAMP(3),
    "requested_ends_at" TIMESTAMP(3),
    "note" TEXT,
    "peer_responded_at" TIMESTAMP(3),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shift_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shift_change_requests_account_id_idx" ON "shift_change_requests"("account_id");

-- CreateIndex
CREATE INDEX "shift_change_requests_branch_id_status_idx" ON "shift_change_requests"("branch_id", "status");

-- CreateIndex
CREATE INDEX "shift_change_requests_requester_id_created_at_idx" ON "shift_change_requests"("requester_id", "created_at");

-- CreateIndex
CREATE INDEX "shift_change_requests_target_membership_id_status_idx" ON "shift_change_requests"("target_membership_id", "status");

-- CreateIndex
CREATE INDEX "shift_change_requests_shift_id_idx" ON "shift_change_requests"("shift_id");

-- CreateIndex
CREATE INDEX "shift_change_requests_target_shift_id_idx" ON "shift_change_requests"("target_shift_id");

-- CreateIndex
CREATE UNIQUE INDEX "shifts_account_id_id_key" ON "shifts"("account_id", "id");

-- AddForeignKey
ALTER TABLE "shift_change_requests" ADD CONSTRAINT "shift_change_requests_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_change_requests" ADD CONSTRAINT "shift_change_requests_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_change_requests" ADD CONSTRAINT "shift_change_requests_account_id_shift_id_fkey" FOREIGN KEY ("account_id", "shift_id") REFERENCES "shifts"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_change_requests" ADD CONSTRAINT "shift_change_requests_account_id_target_shift_id_fkey" FOREIGN KEY ("account_id", "target_shift_id") REFERENCES "shifts"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_change_requests" ADD CONSTRAINT "shift_change_requests_account_id_requester_id_fkey" FOREIGN KEY ("account_id", "requester_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_change_requests" ADD CONSTRAINT "shift_change_requests_account_id_target_membership_id_fkey" FOREIGN KEY ("account_id", "target_membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Bir vardiyada aynı anda en fazla bir açık talep olur.
CREATE UNIQUE INDEX "shift_change_requests_open_per_shift" ON "shift_change_requests"("shift_id")
  WHERE "status" IN ('PENDING_PEER', 'PENDING');

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "shift_change_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_change_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shift_change_requests"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
