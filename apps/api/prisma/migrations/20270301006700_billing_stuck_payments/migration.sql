-- Kayıtlı karttan çekimi sonuçsuz kalan ödemeler (yenileme, yükseltme).
-- Uzlaştırma işi bütün hesaplara bakar; tablo satır düzeyi güvenlik altında
-- olduğu için liste tablo sahibinin yetkisiyle çalışan bir fonksiyondan gelir.
-- Yalnızca hesap ve ödeme kimliği döner.
CREATE FUNCTION billing_stuck_payments(created_before timestamp)
  RETURNS TABLE(account_id uuid, id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT p."account_id", p."id" FROM "payments" p
    WHERE p."status" = 'PENDING'
      AND p."kind" IN ('RENEWAL', 'UPGRADE')
      AND p."provider_ref" = 'pending:' || p."id"::text
      AND p."created_at" <= created_before
    ORDER BY p."created_at"
    LIMIT 200
  $$;
REVOKE ALL ON FUNCTION billing_stuck_payments(timestamp) FROM PUBLIC;
