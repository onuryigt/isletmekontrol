-- Transfer satırının fiyatı.
-- unpriced: gönderimde ürünün maliyeti bilinmiyordu; unit_price ve line_total
--   bu satırda 0 yazılır ama gerçek sıfır değildir.
-- exact_unit_price: fiyat birim çevrimiyle kuruşa tam oturmuyorsa asıl değeri
--   (ör. 111 TL/kg = 11,1 kuruş/g). Tam oturuyorsa boştur.
-- Eski satırlar olduğu gibi kalır: hangisinin gerçek sıfır olduğu bilinmez.
ALTER TABLE "stock_transfer_lines"
  ADD COLUMN "unpriced" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "exact_unit_price" DECIMAL(18,6);
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_price_check"
  CHECK (("exact_unit_price" IS NULL OR "exact_unit_price" >= 0)
    AND (NOT "unpriced" OR ("unit_price" = 0 AND "line_total" = 0 AND "exact_unit_price" IS NULL)));
