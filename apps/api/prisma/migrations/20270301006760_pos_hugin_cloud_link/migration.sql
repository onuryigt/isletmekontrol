-- Hugin Cloud Link: yazar kasa bizim sunucumuza bağlanır, satış emirlerini
-- çeker ve sonucunu bildirir (docs/pos-yazarkasa.md).

-- Cihaz anahtarı. Düz metin hiç saklanmaz, yalnız SHA-256 özeti.
CREATE TABLE "pos_fiscal_cloud_keys" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "key_hash" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "created_by_membership_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "pos_fiscal_cloud_keys_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pos_fiscal_cloud_keys_key_hash_key" ON "pos_fiscal_cloud_keys"("key_hash");
CREATE UNIQUE INDEX "pos_fiscal_cloud_keys_account_id_id_key" ON "pos_fiscal_cloud_keys"("account_id", "id");
CREATE INDEX "pos_fiscal_cloud_keys_account_id_device_id_idx" ON "pos_fiscal_cloud_keys"("account_id", "device_id");

-- Cihaza giden satış emri. Bir adisyonun aynı anda tek açık emri olur.
CREATE TABLE "pos_fiscal_orders" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "amount" INTEGER NOT NULL,
    "ticket_version" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "source" JSONB NOT NULL,
    "result" JSONB,
    "error" TEXT,
    "receipt_no" TEXT,
    "z_no" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "fetched_at" TIMESTAMP(3),
    "result_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_fiscal_orders_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pos_fiscal_orders_account_id_id_key" ON "pos_fiscal_orders"("account_id", "id");
CREATE UNIQUE INDEX "pos_fiscal_orders_account_id_number_key" ON "pos_fiscal_orders"("account_id", "number");
CREATE INDEX "pos_fiscal_orders_account_id_device_id_status_idx" ON "pos_fiscal_orders"("account_id", "device_id", "status");
CREATE INDEX "pos_fiscal_orders_ticket_id_idx" ON "pos_fiscal_orders"("ticket_id");
CREATE UNIQUE INDEX pos_fiscal_orders_open ON pos_fiscal_orders(ticket_id) WHERE status IN ('PENDING', 'FETCHED');

ALTER TABLE pos_fiscal_cloud_keys ADD FOREIGN KEY (account_id, device_id) REFERENCES pos_fiscal_devices(account_id, id) ON DELETE CASCADE;
ALTER TABLE pos_fiscal_orders ADD FOREIGN KEY (account_id, device_id) REFERENCES pos_fiscal_devices(account_id, id) ON DELETE CASCADE;
ALTER TABLE pos_fiscal_orders ADD FOREIGN KEY (account_id, ticket_id) REFERENCES pos_tickets(account_id, id) ON DELETE CASCADE;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_fiscal_cloud_keys','pos_fiscal_orders'] LOOP
    EXECUTE format('ALTER TABLE %I ADD FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;

-- Cihaz isteği oturumsuz gelir. Anahtar özetinden hesap, şube ve cihazı
-- yalnız bu fonksiyon söyler; gerisi o hesabın bağlamında (RLS) çalışır.
-- İptal edilmiş anahtar, arşivlenmiş şube ya da şubesi değişmiş cihaz dönmez.
CREATE FUNCTION pos_fiscal_cloud_key_resolve(hash text)
  RETURNS TABLE (key_id uuid, account_id uuid, branch_id uuid, device_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT k."id", k."account_id", d."branch_id", d."id"
    FROM "pos_fiscal_cloud_keys" k
    JOIN "pos_fiscal_devices" d ON d."account_id" = k."account_id" AND d."id" = k."device_id"
    JOIN "branches" b ON b."account_id" = k."account_id" AND b."id" = d."branch_id"
    WHERE k."key_hash" = hash AND k."revoked_at" IS NULL
      AND d."branch_id" = k."branch_id" AND d."protocol" = 'CLOUD_LINK' AND b."archived_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION pos_fiscal_cloud_key_resolve(text) FROM PUBLIC;
