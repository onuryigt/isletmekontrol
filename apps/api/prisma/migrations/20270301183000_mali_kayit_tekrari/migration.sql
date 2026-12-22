-- Yanıtı kaybolan mali kayıt isteği yeniden gönderilebilsin (docs/mali-kayit-tekrari.md).
-- Satır, kaydın kendisiyle aynı işlemde yazılır. İstek gövdesi tutulmaz, yalnız özeti.
CREATE TABLE "request_keys" (
    "account_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "route" TEXT NOT NULL,
    "body_hash" TEXT NOT NULL,
    "record_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Anahtar kişiye özeldir: başka kişi ya da hesap aynı anahtarı bağımsız kullanır.
    CONSTRAINT "request_keys_pkey" PRIMARY KEY ("account_id", "user_id", "key"),
    CONSTRAINT "request_keys_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- Eski satırların temizliği.
CREATE INDEX "request_keys_created_at_idx" ON "request_keys"("created_at");
ALTER TABLE "request_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "request_keys" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "request_keys"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcıya yalnız süresi geçmiş satırı olan hesapların kimlikleri verilir.
CREATE FUNCTION request_key_expired_account_ids(before TIMESTAMP(3)) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT account_id FROM public.request_keys WHERE created_at < before
$$;
REVOKE ALL ON FUNCTION request_key_expired_account_ids(TIMESTAMP(3)) FROM PUBLIC;
