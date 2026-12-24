-- Pazaryeri komisyon oranının geçmişi: `valid_from` gününden bir sonraki satıra kadar geçerlidir.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE branches IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Şube tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE "pos_channel_commissions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "platform" TEXT NOT NULL,
    "valid_from" DATE NOT NULL,
    "rate_bp" INTEGER,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pos_channel_commissions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pos_channel_commissions_rate_check" CHECK ("rate_bp" BETWEEN 0 AND 10000),
    CONSTRAINT "pos_channel_commissions_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pos_channel_commissions_day_key" ON "pos_channel_commissions"("branch_id", "platform", "valid_from");
CREATE INDEX "pos_channel_commissions_account_id_branch_id_idx" ON "pos_channel_commissions"("account_id", "branch_id");
ALTER TABLE "pos_channel_commissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_channel_commissions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_channel_commissions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
