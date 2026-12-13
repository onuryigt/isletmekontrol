-- 53. aşama: telefonda yönetici ekranları, profil fotoğrafı ve haftalık
-- kişisel özet.

-- Profil fotoğrafı kişiye aittir (bütün hesaplarında aynı görünür); dosya
-- sunucu diskinde durur, burada yalnız anahtarı ve türü tutulur.
ALTER TABLE "users" ADD COLUMN "avatar_key" TEXT;
ALTER TABLE "users" ADD COLUMN "avatar_mime" TEXT;
ALTER TABLE "users" ADD COLUMN "avatar_updated_at" TIMESTAMP(3);

-- Haftalık kişisel özetin gönderim kaydı: aynı kişiye aynı hafta için bir
-- kez gider (sunucu yeniden başlasa ya da iki sunucu çalışsa da).
CREATE TABLE "weekly_summary_sends" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "week_start" DATE NOT NULL,
    "worked_minutes" INTEGER NOT NULL DEFAULT 0,
    "notified" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "weekly_summary_sends_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "weekly_summary_sends_membership_id_week_start_key" ON "weekly_summary_sends"("membership_id", "week_start");
CREATE INDEX "weekly_summary_sends_account_id_week_start_idx" ON "weekly_summary_sends"("account_id", "week_start");

ALTER TABLE "weekly_summary_sends" ADD CONSTRAINT "weekly_summary_sends_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "weekly_summary_sends" ADD CONSTRAINT "weekly_summary_sends_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "weekly_summary_sends" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "weekly_summary_sends" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "weekly_summary_sends"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcının dolaştığı hesaplar: denemede ya da abone olan ve en az bir
-- etkin üyesi bulunanlar. RLS'yi aşmadan hesap listesi alınamadığı için
-- yalnızca kimlik döndüren SECURITY DEFINER işlev.
CREATE FUNCTION weekly_summary_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT a."id" FROM "accounts" a
    WHERE a."status" IN ('TRIAL', 'ACTIVE')
      AND EXISTS (SELECT 1 FROM "memberships" m WHERE m."account_id" = a."id" AND m."status" = 'ACTIVE')
  $$;
REVOKE ALL ON FUNCTION weekly_summary_account_ids() FROM PUBLIC;
