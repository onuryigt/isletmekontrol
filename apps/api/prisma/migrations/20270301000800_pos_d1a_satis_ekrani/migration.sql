-- D1a: satış ekranı geriye dönük düzeltmeleri (docs/pos-kardo-cizelge.md §2.1, §6.4).

-- D1-13: "Kilitle" personel oturumunu sunucuda bitirir. D1-11: PIN'le doğrudan girişte terminal başına deneme sınırı.
ALTER TABLE "pos_terminals"
  ADD COLUMN "staff_sessions_valid_after" TIMESTAMP(3),
  ADD COLUMN "direct_pin_fails" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "direct_pin_locked_until" TIMESTAMP(3);

-- D1-11: PIN'in hane sayısı (terminal o haneye gelince kendiliğinden girer).
ALTER TABLE "pos_staff_pins" ADD COLUMN "pin_length" SMALLINT;

-- D1-10: hızlı ödeme ve yöntem kısayolu (F1–F12).
ALTER TABLE "pos_payment_methods"
  ADD COLUMN "fast_payment" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "shortcut" TEXT;
ALTER TABLE "pos_payment_methods" ADD CONSTRAINT "pos_payment_methods_shortcut_check"
  CHECK ("shortcut" IS NULL OR "shortcut" ~ '^F([1-9]|1[0-2])$');
-- Aynı kısayol işletmenin iki açık yöntemine verilemez.
CREATE UNIQUE INDEX "pos_payment_methods_business_shortcut_key"
  ON "pos_payment_methods" ("business_id", "shortcut")
  WHERE "shortcut" IS NOT NULL AND "archived_at" IS NULL;
