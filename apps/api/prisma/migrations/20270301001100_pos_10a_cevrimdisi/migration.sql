-- POS-10a: çevrimdışı kuyruk (docs/pos-cevrimdisi.md). İstemci kimlikli adisyon,
-- adisyon ve olayda çevrimdışı işareti ve cihaz saati, terminalin son
-- eşitlemesi, işletmenin çevrimdışı ayarları ve eşitleme raporları.

ALTER TABLE "pos_tickets" ADD COLUMN     "offline" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "offline_number" INTEGER,
ADD COLUMN     "client_opened_at" TIMESTAMP(3);

ALTER TABLE "pos_ticket_events" ADD COLUMN     "offline" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "client_at" TIMESTAMP(3);

ALTER TABLE "pos_terminals" ADD COLUMN     "last_sync_at" TIMESTAMP(3);

ALTER TABLE "pos_settings" ADD COLUMN     "offline" JSONB;

CREATE TABLE "pos_sync_reports" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "terminal_id" UUID NOT NULL,
    "membership_id" UUID,
    "staff_name" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3),
    "queued" INTEGER NOT NULL DEFAULT 0,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "conflicts" INTEGER NOT NULL DEFAULT 0,
    "discarded" INTEGER NOT NULL DEFAULT 0,
    "test" BOOLEAN NOT NULL DEFAULT false,
    "detail" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_sync_reports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pos_sync_reports_account_id_idx" ON "pos_sync_reports"("account_id");

CREATE INDEX "pos_sync_reports_terminal_id_created_at_idx" ON "pos_sync_reports"("terminal_id", "created_at");

ALTER TABLE "pos_sync_reports" ADD CONSTRAINT "pos_sync_reports_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_sync_reports" ADD CONSTRAINT "pos_sync_reports_account_id_terminal_id_fkey" FOREIGN KEY ("account_id", "terminal_id") REFERENCES "pos_terminals"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "pos_sync_reports" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "pos_sync_reports" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "pos_sync_reports" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
