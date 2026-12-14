-- Yalnız panel sınıflandırması. Eski promosyonların koşulları korunur.
ALTER TABLE "pos_promotions" ADD COLUMN "kind" TEXT
  CHECK ("kind" IN ('CAMPAIGN', 'HAPPY_HOUR', 'TIMED'));
