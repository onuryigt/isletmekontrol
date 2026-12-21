-- Genel merkez ↔ şube yazışması, ürün önerisi ve geri bildirimi, destek
-- talebinde ayrı "İptal edildi" durumu ve ilk yanıt zamanı.

-- Destek talebi: ilk yanıt ve iptal zamanı.
ALTER TABLE "support_tickets" ADD COLUMN "first_support_reply_at" TIMESTAMP(3);
ALTER TABLE "support_tickets" ADD COLUMN "cancelled_at" TIMESTAMP(3);
ALTER TABLE "support_tickets" DROP CONSTRAINT "support_tickets_status_check";
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_status_check" CHECK ("status" IN ('OPEN', 'ANSWERED', 'CLOSED', 'CANCELLED'));

-- Var olan talepler: ilk yanıt yazışmadaki ilk destek mesajından.
ALTER TABLE "support_tickets" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "support_messages" NO FORCE ROW LEVEL SECURITY;
UPDATE "support_tickets" t SET "first_support_reply_at" = m.first_at
FROM (SELECT "ticket_id", min("created_at") AS first_at FROM "support_messages" WHERE "from_support" GROUP BY "ticket_id") m
WHERE m."ticket_id" = t."id";
-- Eskiden "kapandı + iptal notu" olarak tutulan iptaller ayrı duruma geçer.
UPDATE "support_tickets" t SET "status" = 'CANCELLED', "cancelled_at" = t."closed_at"
WHERE t."status" = 'CLOSED' AND t."first_support_reply_at" IS NULL AND NOT t."closed_by_support"
  AND EXISTS (SELECT 1 FROM "support_messages" m WHERE m."ticket_id" = t."id" AND m."body" = 'Talep, açan kişi tarafından iptal edildi.');
ALTER TABLE "support_tickets" FORCE ROW LEVEL SECURITY;
ALTER TABLE "support_messages" FORCE ROW LEVEL SECURITY;

CREATE TABLE "hq_conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "subject" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'GENERAL',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "started_by" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "group_id" UUID,
    "reply_due_at" TIMESTAMP(3),
    "message_count" INTEGER NOT NULL DEFAULT 0,
    "last_message_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_message_side" TEXT NOT NULL,
    "hq_read_at" TIMESTAMP(3),
    "hq_read_by_name" TEXT,
    "branch_read_at" TIMESTAMP(3),
    "branch_read_by_name" TEXT,
    "task_id" UUID,
    "support_ticket_id" UUID,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hq_conversations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hq_conversations_account_id_number_key" ON "hq_conversations"("account_id", "number");
CREATE UNIQUE INDEX "hq_conversations_account_id_id_key" ON "hq_conversations"("account_id", "id");
CREATE INDEX "hq_conversations_account_id_branch_id_last_message_at_idx" ON "hq_conversations"("account_id", "branch_id", "last_message_at");
ALTER TABLE "hq_conversations" ADD CONSTRAINT "hq_conversations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hq_conversations" ADD CONSTRAINT "hq_conversations_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hq_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "side" TEXT NOT NULL,
    "author_membership_id" UUID,
    "author_name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "file_key" TEXT,
    "file_name" TEXT,
    "file_mime" TEXT,
    "file_size" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hq_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hq_messages_account_id_idx" ON "hq_messages"("account_id");
CREATE INDEX "hq_messages_conversation_id_created_at_idx" ON "hq_messages"("conversation_id", "created_at");
ALTER TABLE "hq_messages" ADD CONSTRAINT "hq_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "hq_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "product_feedback" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "page" TEXT,
    "rating" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "team_note" TEXT,
    "team_note_at" TIMESTAMP(3),
    "created_by_user_id" UUID,
    "created_by_membership_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "product_feedback_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "product_feedback_account_id_created_at_idx" ON "product_feedback"("account_id", "created_at");
CREATE INDEX "product_feedback_status_created_at_idx" ON "product_feedback"("status", "created_at");
ALTER TABLE "product_feedback" ADD CONSTRAINT "product_feedback_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hq_conversations', 'hq_messages', 'product_feedback']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;

-- Platform destek listesi: iptal edilenler ayrı süzgeçte, "süren"e girmez;
-- ilk yanıt zamanı da döner.
DROP FUNCTION platform_support_tickets(text, text, int, int);
CREATE FUNCTION platform_support_tickets(q text, status_filter text, lim int, off int)
  RETURNS TABLE (
    id uuid, account_id uuid, account_name text, number int, category text, subject text, status text,
    created_by_name text, created_by_email text, phone text, message_count int,
    last_message_at TIMESTAMP(3), last_support_reply_at TIMESTAMP(3), created_at TIMESTAMP(3),
    first_support_reply_at TIMESTAMP(3), total_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY
    SELECT t."id", t."account_id", a."name", t."number", t."category", t."subject", t."status",
           t."created_by_name", t."created_by_email", t."phone", t."message_count",
           t."last_message_at", t."last_support_reply_at", t."created_at", t."first_support_reply_at", count(*) OVER ()
    FROM "support_tickets" t
    JOIN "accounts" a ON a."id" = t."account_id"
    WHERE CASE coalesce(status_filter, 'active')
        WHEN 'all' THEN true
        WHEN 'active' THEN t."status" NOT IN ('CLOSED', 'CANCELLED')
        WHEN 'open' THEN t."status" = 'OPEN'
        WHEN 'answered' THEN t."status" = 'ANSWERED'
        WHEN 'closed' THEN t."status" = 'CLOSED'
        WHEN 'cancelled' THEN t."status" = 'CANCELLED'
        ELSE false END
      AND (q IS NULL OR q = '' OR t."subject" ILIKE '%' || q || '%' OR a."name" ILIKE '%' || q || '%'
           OR coalesce(t."created_by_email", '') ILIKE '%' || q || '%' OR t."created_by_name" ILIKE '%' || q || '%')
    ORDER BY (t."category" = 'URGENT' AND t."status" = 'OPEN') DESC, t."last_message_at" DESC, t."id"
    LIMIT greatest(least(lim, 200), 1) OFFSET greatest(off, 0);
  END
  $$;
REVOKE ALL ON FUNCTION platform_support_tickets(text, text, int, int) FROM PUBLIC;

-- Platform paneli: bütün hesapların önerileri (yalnız platform yöneticisi).
CREATE FUNCTION platform_product_feedback(q text, status_filter text, kind_filter text, lim int, off int)
  RETURNS TABLE (
    id uuid, account_id uuid, account_name text, kind text, title text, body text, page text, rating int,
    status text, team_note text, team_note_at TIMESTAMP(3), created_by_name text, created_at TIMESTAMP(3), total_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN QUERY
    SELECT f."id", f."account_id", a."name", f."kind", f."title", f."body", f."page", f."rating",
           f."status", f."team_note", f."team_note_at", f."created_by_name", f."created_at", count(*) OVER ()
    FROM "product_feedback" f
    JOIN "accounts" a ON a."id" = f."account_id"
    WHERE (status_filter IS NULL OR status_filter = 'all'
           OR (status_filter = 'active' AND f."status" IN ('NEW', 'REVIEWING', 'PLANNED'))
           OR f."status" = upper(status_filter))
      AND (kind_filter IS NULL OR kind_filter = '' OR kind_filter = 'all' OR f."kind" = upper(kind_filter))
      AND (q IS NULL OR q = '' OR f."title" ILIKE '%' || q || '%' OR f."body" ILIKE '%' || q || '%' OR a."name" ILIKE '%' || q || '%')
    ORDER BY (f."status" = 'NEW') DESC, f."created_at" DESC, f."id"
    LIMIT greatest(least(lim, 200), 1) OFFSET greatest(off, 0);
  END
  $$;
REVOKE ALL ON FUNCTION platform_product_feedback(text, text, text, int, int) FROM PUBLIC;

-- Platform paneli: önerinin hesabı (durum değişikliği hesabın bağlamında yazılır).
CREATE FUNCTION platform_product_feedback_account(feedback uuid) RETURNS uuid
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS
  $$
  BEGIN
    PERFORM platform_require_admin();
    RETURN (SELECT f."account_id" FROM "product_feedback" f WHERE f."id" = feedback);
  END
  $$;
REVOKE ALL ON FUNCTION platform_product_feedback_account(uuid) FROM PUBLIC;
