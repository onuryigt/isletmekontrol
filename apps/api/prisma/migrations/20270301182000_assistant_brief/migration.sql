-- Kişisel ve varsayılan kapalı. Son iş günü, kullanıcı saati değiştirirse de ikinci özeti engeller.
ALTER TABLE "notification_preferences"
  ADD COLUMN "assistant_brief_branch_id" UUID,
  ADD COLUMN "assistant_brief_hour" INTEGER NOT NULL DEFAULT 9 CHECK ("assistant_brief_hour" BETWEEN 0 AND 23),
  ADD COLUMN "assistant_brief_risks_only" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "assistant_brief_next_at" TIMESTAMP(3),
  ADD COLUMN "assistant_brief_last_day" DATE;
CREATE INDEX "notification_preferences_assistant_brief_next_at_idx" ON "notification_preferences"("assistant_brief_next_at");

-- Zamanlayıcıya yalnız zamanı gelen hesapların kimlikleri verilir.
CREATE FUNCTION assistant_brief_due_account_ids(due_before TIMESTAMP(3))
  RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
  $$
    SELECT DISTINCT "account_id" FROM public."notification_preferences"
    WHERE "assistant_brief_next_at" <= due_before
  $$;
REVOKE ALL ON FUNCTION assistant_brief_due_account_ids(TIMESTAMP(3)) FROM PUBLIC;
