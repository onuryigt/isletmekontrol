-- Yerel merkez (docs/pos-cevrimdisi.md §23.9): şubenin ana kasası, şube sırrı,
-- ana kasanın bildirdiği yerel adresler; aktarılan işlemde taşıyan ana kasa.
-- Olay günlüğü (pos_ticket_events) değiştirilemez; taşıyan ana kasa ayrı,
-- yalnız eklenen pos_relayed_ops satırında durur.

-- AlterTable
ALTER TABLE "pos_bridges" ADD COLUMN     "hub_seen_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "pos_branch_hubs" (
    "branch_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "hub_terminal_id" UUID,
    "epoch" INTEGER NOT NULL DEFAULT 0,
    "secret" TEXT,
    "prev_secret" TEXT,
    "addresses" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "port" INTEGER,
    "reported_at" TIMESTAMP(3),
    "rotated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_branch_hubs_pkey" PRIMARY KEY ("branch_id")
);

-- CreateIndex
CREATE INDEX "pos_branch_hubs_account_id_idx" ON "pos_branch_hubs"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_branch_hubs_account_id_branch_id_key" ON "pos_branch_hubs"("account_id", "branch_id");

-- AddForeignKey
ALTER TABLE "pos_branch_hubs" ADD CONSTRAINT "pos_branch_hubs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_branch_hubs" ADD CONSTRAINT "pos_branch_hubs_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_branch_hubs" ADD CONSTRAINT "pos_branch_hubs_hub_terminal_id_fkey" FOREIGN KEY ("hub_terminal_id") REFERENCES "pos_terminals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Sır ve adres dizisi sınırları (uygulama da denetler).
ALTER TABLE "pos_branch_hubs" ADD CONSTRAINT "pos_branch_hubs_epoch_check" CHECK ("epoch" >= 0);
ALTER TABLE "pos_branch_hubs" ADD CONSTRAINT "pos_branch_hubs_port_check" CHECK ("port" IS NULL OR "port" BETWEEN 1024 AND 65535);
ALTER TABLE "pos_branch_hubs" ADD CONSTRAINT "pos_branch_hubs_addresses_check" CHECK (cardinality("addresses") <= 8);
ALTER TABLE "pos_branch_hubs" ADD CONSTRAINT "pos_branch_hubs_secret_check" CHECK (("hub_terminal_id" IS NULL) OR ("secret" IS NOT NULL));

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "pos_branch_hubs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "pos_branch_hubs" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "pos_branch_hubs" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- CreateTable
CREATE TABLE "pos_relayed_ops" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "client_op_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "relay_terminal_id" UUID NOT NULL,
    "origin_terminal_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_relayed_ops_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_relayed_ops_account_id_idx" ON "pos_relayed_ops"("account_id");

-- CreateIndex
CREATE INDEX "pos_relayed_ops_relay_terminal_id_created_at_idx" ON "pos_relayed_ops"("relay_terminal_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pos_relayed_ops_account_id_client_op_id_key" ON "pos_relayed_ops"("account_id", "client_op_id");

-- AddForeignKey
ALTER TABLE "pos_relayed_ops" ADD CONSTRAINT "pos_relayed_ops_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Yalnız eklenir (olay günlüğü gibi).
CREATE TRIGGER pos_relayed_ops_immutable BEFORE UPDATE ON "pos_relayed_ops" FOR EACH ROW EXECUTE FUNCTION pos_immutable_row();

ALTER TABLE "pos_relayed_ops" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "pos_relayed_ops" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "pos_relayed_ops" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
