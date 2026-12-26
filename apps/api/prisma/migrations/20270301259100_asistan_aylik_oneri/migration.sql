-- Ay sonu önerisi: kişisel ve varsayılan kapalı. Hazırlanan ay bir kez yazılır;
-- başlanan ay, yarıda kalan işin yeniden denenince ikinci kez kredi harcamasını engeller.
ALTER TABLE "notification_preferences"
  ADD COLUMN "assistant_monthly_branch_id" UUID,
  ADD COLUMN "assistant_monthly_comment" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "assistant_monthly_next_at" TIMESTAMP(3),
  ADD COLUMN "assistant_monthly_started" DATE,
  ADD COLUMN "assistant_monthly_last" DATE;

-- Zamanlayıcıya yalnız zamanı gelen hesapların kimlikleri verilir.
CREATE FUNCTION assistant_monthly_due_account_ids(due_before TIMESTAMP(3))
  RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
  $$
    SELECT DISTINCT "account_id" FROM public."notification_preferences"
    WHERE "assistant_monthly_next_at" <= due_before
  $$;
REVOKE ALL ON FUNCTION assistant_monthly_due_account_ids(TIMESTAMP(3)) FROM PUBLIC;
