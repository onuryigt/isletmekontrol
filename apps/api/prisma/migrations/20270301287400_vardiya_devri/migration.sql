-- Vardiya devir notu: giden vardiyanın yazdığı not, devrettiği işler ve devralanlar.
-- Bitmeyen iş kapatılana kadar şubede açık kalır; devir geri alınırsa işleri de düşer.
-- shift_handovers ve shift_handover_items üzerindeki (account_id, id) benzersizliği
-- alt tabloların aynı hesaba bağlanmasını sağlar.
CREATE TABLE "shift_handovers" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "note" VARCHAR(2000),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawn_at" TIMESTAMP(3),
    "withdrawn_by_id" UUID,

    CONSTRAINT "shift_handovers_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "shift_handover_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "handover_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "text" VARCHAR(300) NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "done_at" TIMESTAMP(3),
    "done_by_id" UUID,

    CONSTRAINT "shift_handover_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shift_handover_items_done_check" CHECK (("done_at" IS NULL) = ("done_by_id" IS NULL))
);
CREATE TABLE "shift_handover_receipts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "handover_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shift_handover_receipts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "shift_handovers_account_id_id_key" ON "shift_handovers"("account_id", "id");
CREATE INDEX "shift_handovers_account_id_branch_id_created_at_idx" ON "shift_handovers"("account_id", "branch_id", "created_at");
CREATE INDEX "shift_handover_items_account_id_handover_id_position_idx" ON "shift_handover_items"("account_id", "handover_id", "position");
CREATE UNIQUE INDEX "shift_handover_receipts_handover_id_user_id_key" ON "shift_handover_receipts"("handover_id", "user_id");
CREATE INDEX "shift_handover_receipts_account_id_handover_id_idx" ON "shift_handover_receipts"("account_id", "handover_id");

ALTER TABLE "shift_handovers" ADD CONSTRAINT "shift_handovers_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_handovers" ADD CONSTRAINT "shift_handovers_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_handover_items" ADD CONSTRAINT "shift_handover_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_handover_items" ADD CONSTRAINT "shift_handover_items_account_id_handover_id_fkey" FOREIGN KEY ("account_id", "handover_id") REFERENCES "shift_handovers"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_handover_receipts" ADD CONSTRAINT "shift_handover_receipts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_handover_receipts" ADD CONSTRAINT "shift_handover_receipts_account_id_handover_id_fkey" FOREIGN KEY ("account_id", "handover_id") REFERENCES "shift_handovers"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "shift_handovers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_handovers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shift_handovers" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "shift_handover_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_handover_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shift_handover_items" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "shift_handover_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_handover_receipts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shift_handover_receipts" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
