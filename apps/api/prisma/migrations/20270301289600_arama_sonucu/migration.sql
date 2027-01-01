-- Gelen telefon aramasının sonucu: kasada açıldı mı, kaçtıysa sipariş geldi mi. Numara ve kimlik yazılmaz.
-- Eski sürüm okumaz ve yazmaz.
CREATE TABLE "pos_phone_attempts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "outcome" TEXT NOT NULL,
    "known" BOOLEAN NOT NULL,

    CONSTRAINT "pos_phone_attempts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pos_phone_attempts_outcome_check" CHECK ("outcome" IN ('ANSWERED', 'ORDERED', 'LOST'))
);

CREATE INDEX "pos_phone_attempts_account_id_branch_id_at_idx" ON "pos_phone_attempts"("account_id", "branch_id", "at");

ALTER TABLE "pos_phone_attempts" ADD CONSTRAINT "pos_phone_attempts_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_phone_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_phone_attempts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_phone_attempts" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
