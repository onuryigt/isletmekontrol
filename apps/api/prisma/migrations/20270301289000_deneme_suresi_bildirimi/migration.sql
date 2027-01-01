-- "Deneme süresi bitiyor" bildirimi hangi son gün için gönderildi.
ALTER TABLE "memberships" ADD COLUMN "probation_notified_for" DATE;

-- Zamanlayıcı: son iki ayda işe başlamış çalışanı olan, kullanılabilir durumdaki hesaplar.
CREATE FUNCTION probation_due_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT m."account_id" FROM "memberships" m
    JOIN "accounts" a ON a."id" = m."account_id"
    WHERE m."status" = 'ACTIVE' AND m."hired_on" >= CURRENT_DATE - 64 AND a."status" IN ('TRIAL', 'ACTIVE')
  $$;
REVOKE ALL ON FUNCTION probation_due_account_ids() FROM PUBLIC;
