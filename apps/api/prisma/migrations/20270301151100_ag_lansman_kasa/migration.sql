-- Kapanış turu (k-ag), ikinci adım: lansmanın kasada gerçekten satışa açılması.
-- "Satışa aç" hedef şubelerde ürünü açar (şube satış durumu ve tükendi işareti);
-- önceki durum pos_before'a yazılır, geri alma bununla eski hâline döner.
-- auto_live: lansman günü gelince zamanlayıcı kendiliğinden açar.
ALTER TABLE "product_launches"
  ADD COLUMN "auto_live" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "live_at" TIMESTAMP(3),
  ADD COLUMN "live_by_name" VARCHAR(160),
  ADD COLUMN "pos_before" JSONB;

-- Zamanlayıcı hesapları RLS dışında sayar; yalnız hesap kimliği döner.
CREATE FUNCTION product_launch_due_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT l."account_id" FROM "product_launches" l
    JOIN "accounts" a ON a."id" = l."account_id"
    WHERE l."status" = 'PLANNED' AND l."auto_live" AND l."item_id" IS NOT NULL
      AND l."launch_on" <= (now() AT TIME ZONE 'Europe/Istanbul')::date
      AND a."status" IN ('TRIAL', 'ACTIVE')
  $$;
REVOKE ALL ON FUNCTION product_launch_due_account_ids() FROM PUBLIC;
