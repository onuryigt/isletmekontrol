-- 6. aşama: telefon uygulamasının bildirim (push) adresleri.
-- CreateTable
CREATE TABLE "push_devices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "push_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "push_devices_membership_id_idx" ON "push_devices"("membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "push_devices_account_id_token_key" ON "push_devices"("account_id", "token");

-- AddForeignKey
ALTER TABLE "push_devices" ADD CONSTRAINT "push_devices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_devices" ADD CONSTRAINT "push_devices_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "push_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "push_devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "push_devices"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
