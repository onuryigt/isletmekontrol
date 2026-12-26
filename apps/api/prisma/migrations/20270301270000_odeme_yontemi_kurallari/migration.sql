-- Ödeme yönteminin kuralları: hangi roller kullanabilir, en çok yüzde kaç bahşiş alınır.
-- Boş liste ve boş tavan bugünkü gibidir (herkes kullanır, tavan yok).
ALTER TABLE "pos_payment_methods" ADD COLUMN "role_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "tip_max_percent" INTEGER,
  ADD CONSTRAINT "pos_payment_methods_tip_max_percent_check" CHECK ("tip_max_percent" BETWEEN 1 AND 100);
