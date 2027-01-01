-- Gelen telefon aramasının sonucu: siparişe döndü mü. Numara ve kimlik yazılmaz.
-- Eski sürüm okumaz ve yazmaz.
CREATE TABLE "pos_phone_attempts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "outcome" TEXT NOT NULL,
    "known" BOOLEAN NOT NULL,

    CONSTRAINT "pos_phone_attempts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pos_phone_attempts_outcome_check" CHECK ("outcome" IN ('ORDERED', 'EXISTING', 'LOST'))
);

CREATE INDEX "pos_phone_attempts_account_id_branch_id_at_idx" ON "pos_phone_attempts"("account_id", "branch_id", "at");
CREATE INDEX "pos_phone_attempts_at_idx" ON "pos_phone_attempts"("at");

ALTER TABLE "pos_phone_attempts" ADD CONSTRAINT "pos_phone_attempts_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_phone_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_phone_attempts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_phone_attempts" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- 90 günü geçen sonucu kalan hesap, yeni arama gelmese de işlenir.
CREATE OR REPLACE FUNCTION pos_delivery_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT account_id FROM pos_deliveries WHERE kitchen_at IS NULL AND kitchen_due <= now() AT TIME ZONE 'UTC' AND status = 'ACCEPTED'
  UNION SELECT account_id FROM pos_addresses WHERE expires_at <= now() AT TIME ZONE 'UTC'
  UNION SELECT account_id FROM pos_service_calls WHERE phone_cipher IS NOT NULL AND created_at < (now() AT TIME ZONE 'UTC') - interval '1 day'
  UNION SELECT account_id FROM pos_phone_attempts WHERE at < (now() AT TIME ZONE 'UTC') - interval '90 days'
$$;
