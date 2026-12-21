-- Taslak vardiya: yönetici haftayı taslak olarak kurar, "Tümünü onayla" ile
-- gerçek vardiyaya çevirir. Taslak personele görünmez, bildirim gitmez,
-- giriş-çıkış ve raporlarda hesaba katılmaz.
CREATE TABLE "shift_drafts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "station_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shift_drafts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shift_drafts_range_check" CHECK ("ends_at" > "starts_at")
);

CREATE INDEX "shift_drafts_account_id_idx" ON "shift_drafts"("account_id");
CREATE INDEX "shift_drafts_branch_id_starts_at_idx" ON "shift_drafts"("branch_id", "starts_at");
CREATE INDEX "shift_drafts_membership_id_starts_at_idx" ON "shift_drafts"("membership_id", "starts_at");

ALTER TABLE "shift_drafts" ADD CONSTRAINT "shift_drafts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_drafts" ADD CONSTRAINT "shift_drafts_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_drafts" ADD CONSTRAINT "shift_drafts_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_drafts" ADD CONSTRAINT "shift_drafts_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "stations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "shift_drafts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_drafts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shift_drafts"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
