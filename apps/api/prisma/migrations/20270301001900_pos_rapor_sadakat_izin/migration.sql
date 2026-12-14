-- İzin, üye ve adres özeti birlikte eşleştiğinde geçerlidir.
CREATE TABLE "pos_loyalty_email_consents" (
    "account_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "email_digest" CHAR(64) NOT NULL,
    "verified_at" TIMESTAMP(3),
    "campaign_allowed" BOOLEAN,
    "recorded_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "pos_loyalty_email_consents_pkey" PRIMARY KEY ("account_id", "member_id"),
    CONSTRAINT "pos_loyalty_email_consents_account_id_member_id_fkey"
      FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "pos_loyalty_email_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_loyalty_email_consents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_loyalty_email_consents"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
