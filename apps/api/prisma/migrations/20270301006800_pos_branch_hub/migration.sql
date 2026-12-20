-- Yerel merkez (docs/pos-cevrimdisi.md §23.9): şubenin ana kasası, dönemlik
-- şube sırları (taşıma sırrı ve ana kasanın bilmediği işlem sırrı), ana
-- kasanın bildirdiği yerel adresler; aktarılan işlemde taşıyan ana kasa;
-- personelin terminalde PIN ile giriş kaydı (aktarımda personel kanıtı).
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
    -- Son 5 dönem, yeniden eskiye: [{"e": dönem, "s": şifreli taşıma sırrı, "o": şifreli işlem sırrı, "t": başlangıç ms}].
    "keys" JSONB NOT NULL DEFAULT '[]',
    -- Değiştirilen ana kasalar (son 5): [{"terminalId", "until"}]; her biri until'e kadar aktarım yapabilir.
    "handovers" JSONB NOT NULL DEFAULT '[]',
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
ALTER TABLE "pos_branch_hubs" ADD CONSTRAINT "pos_branch_hubs_keys_check" CHECK (jsonb_typeof("keys") = 'array' AND jsonb_array_length("keys") <= 5);
ALTER TABLE "pos_branch_hubs" ADD CONSTRAINT "pos_branch_hubs_keys_present_check" CHECK (("hub_terminal_id" IS NULL) OR (jsonb_array_length("keys") > 0));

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

-- Aktarılan işlem, uygulandığı işlemde (transaction) işaretlenir: uygulama
-- yalnız aktarım yolunda `app.relay_op_id` ve `app.relay_terminal_id`
-- ayarlarını verir; o işlemin olayı eklenince taşıyan ana kasa yazılır.
CREATE OR REPLACE FUNCTION pos_mark_relayed_op() RETURNS trigger AS $$
BEGIN
  IF NEW.client_op_id IS NOT NULL AND NEW.terminal_id IS NOT NULL AND NEW.membership_id IS NOT NULL
     AND NEW.client_op_id::text = nullif(current_setting('app.relay_op_id', true), '')
     AND nullif(current_setting('app.relay_terminal_id', true), '') IS NOT NULL THEN
    INSERT INTO "pos_relayed_ops" ("id", "account_id", "client_op_id", "ticket_id", "relay_terminal_id", "origin_terminal_id", "membership_id")
    VALUES (gen_random_uuid(), NEW.account_id, NEW.client_op_id, NEW.ticket_id, current_setting('app.relay_terminal_id')::uuid, NEW.terminal_id, NEW.membership_id)
    ON CONFLICT ("account_id", "client_op_id") DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER pos_ticket_events_relay_mark AFTER INSERT ON "pos_ticket_events" FOR EACH ROW EXECUTE FUNCTION pos_mark_relayed_op();

-- CreateTable
CREATE TABLE "pos_staff_logins" (
    "account_id" UUID NOT NULL,
    "terminal_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "last_at" TIMESTAMP(3) NOT NULL,
    -- Son girişler (saatte en çok bir): aktarılan işlemden önceki girişi bulmak için.
    "recent" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[],

    CONSTRAINT "pos_staff_logins_pkey" PRIMARY KEY ("terminal_id", "membership_id")
);

-- CreateIndex
CREATE INDEX "pos_staff_logins_account_id_idx" ON "pos_staff_logins"("account_id");

-- AddForeignKey
ALTER TABLE "pos_staff_logins" ADD CONSTRAINT "pos_staff_logins_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_staff_logins" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "pos_staff_logins" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "pos_staff_logins" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
