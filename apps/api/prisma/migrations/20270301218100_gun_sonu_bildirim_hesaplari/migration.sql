-- Zamanlayıcı hesap bağlamı olmadan çalışır; bu işlevler yalnız işi olabilecek hesapların kimliklerini verir.

-- İş günü bittikten sonra açık kalan ve bildirimi gitmemiş adisyonu olan hesaplar. Şube başına
-- (branch_id, status, opened_at) dizininden okunur; yeniden açılan adisyon yeniden sayılır,
-- teslim zamanı gelmemiş ileri tarihli sipariş sayılmaz.
CREATE FUNCTION pos_open_ticket_account_ids(at_time timestamp) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT b.account_id FROM branches b
  WHERE b.archived_at IS NULL AND EXISTS (
    SELECT 1 FROM pos_tickets t
    WHERE t.branch_id = b.id AND t.status = 'OPEN' AND t.opened_at < at_time
      AND COALESCE(t.reopened_at, t.opened_at) < at_time
      AND NOT EXISTS (
        SELECT 1 FROM pos_deliveries d
        WHERE d.account_id = t.account_id AND d.ticket_id = t.id AND d.promised_at >= at_time)
      AND NOT EXISTS (
        SELECT 1 FROM scheduled_notice_logs l
        WHERE l.account_id = t.account_id AND l.entity_id = t.id AND l.kind = 'OPEN_TICKET'
          AND l.created_at >= COALESCE(t.reopened_at, t.opened_at)))
$$;
REVOKE ALL ON FUNCTION pos_open_ticket_account_ids(timestamp) FROM PUBLIC;

-- Mesaiye gelmeyen kişi iş günü bitince bildirilir: sabah biten vardiyanın hesabı ertesi gün de seçilmeli
-- (yalnız "vardiya bitişi" süresi 1 günden 2 güne çıktı).
CREATE OR REPLACE FUNCTION scheduled_notice_account_ids(at_time timestamp)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT a."id" FROM "accounts" a
    WHERE a."status" IN ('TRIAL', 'ACTIVE') AND (
      EXISTS (SELECT 1 FROM "shifts" s WHERE s."account_id" = a."id"
              AND s."starts_at" < at_time + interval '2 days' AND s."ends_at" > at_time - interval '2 days')
      OR EXISTS (SELECT 1 FROM "attendance_records" r WHERE r."account_id" = a."id" AND r."clock_out_at" IS NULL)
      OR EXISTS (SELECT 1 FROM "tasks" t WHERE t."account_id" = a."id" AND t."due_at" IS NOT NULL
                 AND t."due_at" BETWEEN at_time - interval '3 days' AND at_time + interval '1 day')
      OR EXISTS (SELECT 1 FROM "announcements" n WHERE n."account_id" = a."id"
                 AND n."status" = 'SCHEDULED' AND n."send_at" <= at_time)
    )
  $$;
