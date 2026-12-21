-- Üstünlük turu (u-personel): davet bağlantısının açılması ("görüldü"), eğitim oturumu hatırlatması,
-- denetim formunda günlük anket kipi ve personelin günlük anket yanıtları.

ALTER TABLE "invitations" ADD COLUMN "first_opened_at" TIMESTAMP(3);
ALTER TABLE "invitations" ADD COLUMN "last_opened_at" TIMESTAMP(3);
ALTER TABLE "invitations" ADD COLUMN "open_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "training_sessions" ADD COLUMN "reminder_sent_at" TIMESTAMP(3);

ALTER TABLE "inspection_forms" ADD COLUMN "daily_survey" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "inspection_survey_responses" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "person_name" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "answers" JSONB NOT NULL DEFAULT '[]',
    "yes_count" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inspection_survey_responses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inspection_survey_responses_counts_check" CHECK ("total" > 0 AND "yes_count" BETWEEN 0 AND "total"),
    CONSTRAINT "inspection_survey_responses_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "inspection_survey_responses_form_fkey" FOREIGN KEY ("account_id", "form_id") REFERENCES "inspection_forms"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "inspection_survey_responses_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "inspection_survey_responses_form_id_membership_id_day_key" ON "inspection_survey_responses"("form_id", "membership_id", "day");
CREATE INDEX "inspection_survey_responses_account_id_form_id_day_idx" ON "inspection_survey_responses"("account_id", "form_id", "day");
ALTER TABLE "inspection_survey_responses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_survey_responses" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inspection_survey_responses"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Eğitim oturumu hatırlatması: zamanlayıcı yalnız yakında başlayacak, hatırlatması gitmemiş oturumu olan hesapları gezer.
CREATE FUNCTION training_reminder_account_ids(p_from timestamp, p_to timestamp)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT s."account_id" FROM "training_sessions" s
    JOIN "accounts" a ON a."id" = s."account_id"
    WHERE s."status" = 'PLANNED' AND s."reminder_sent_at" IS NULL
      AND s."starts_at" > p_from AND s."starts_at" <= p_to
      AND a."status" IN ('TRIAL', 'ACTIVE')
  $$;
REVOKE ALL ON FUNCTION training_reminder_account_ids(timestamp, timestamp) FROM PUBLIC;
