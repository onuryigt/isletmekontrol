-- k4-sadakat: sadakat üyesine doğum günü kutlaması.
-- Programda anahtar (varsayılan kapalı), isteğe bağlı puan/damga ve hediye kodu;
-- üyede iletişim izni; üye başına yılda bir gönderim ve gönderim kaydı.

ALTER TABLE "loyalty_programs"
    ADD COLUMN "birthday_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "birthday_bonus" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "birthday_gift_product_id" UUID,
    ADD COLUMN "birthday_message" TEXT,
    ADD CONSTRAINT "loyalty_programs_birthday_bonus_check" CHECK ("birthday_bonus" >= 0);

-- Ticari ileti (kutlama, kampanya) için ayrı iletişim izni. Kayıttaki açık rıza (consent_at) bunun yerine geçmez.
ALTER TABLE "loyalty_members" ADD COLUMN "contact_consent_at" TIMESTAMP(3);

CREATE TABLE "loyalty_birthday_sends" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "trigger" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "bonus_points" INTEGER NOT NULL DEFAULT 0,
    "gift_code" TEXT,
    "gift_name" TEXT,
    "gift_redemption_id" UUID,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sent_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "loyalty_birthday_sends_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "loyalty_birthday_sends_member_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "loyalty_birthday_sends_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "loyalty_birthday_sends_trigger_check" CHECK ("trigger" IN ('AUTO', 'MANUAL')),
    CONSTRAINT "loyalty_birthday_sends_status_check" CHECK ("status" IN ('PENDING', 'SENT', 'FAILED'))
);
-- Üye başına yılda bir kutlama (puan ve hediye bir kez verilir).
CREATE UNIQUE INDEX "loyalty_birthday_sends_once_key" ON "loyalty_birthday_sends"("member_id", "year");
CREATE INDEX "loyalty_birthday_sends_account_id_idx" ON "loyalty_birthday_sends"("account_id");
CREATE INDEX "loyalty_birthday_sends_business_idx" ON "loyalty_birthday_sends"("business_id", "created_at");
ALTER TABLE "loyalty_birthday_sends" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_birthday_sends" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_birthday_sends"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcı: kutlaması açık programı olan hesaplar (satır güvenliğini aşmadan yalnız hesap kimliği döner).
CREATE FUNCTION loyalty_birthday_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT account_id FROM loyalty_programs WHERE active AND birthday_enabled
$$;
REVOKE ALL ON FUNCTION loyalty_birthday_due_accounts() FROM PUBLIC;

-- Doğum günü hediye kodu puansız verilir (katalogdan alınan kodlar yine puanlı).
ALTER TABLE "mobile_gift_redemptions" DROP CONSTRAINT "mobile_gift_redemptions_values_check";
ALTER TABLE "mobile_gift_redemptions" ADD CONSTRAINT "mobile_gift_redemptions_values_check" CHECK ("points" >= 0 AND "status" IN ('ISSUED', 'REDEEMED', 'CANCELLED', 'EXPIRED'));
