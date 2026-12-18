-- Eski yöntemlerde print_receipt bir öneriydi. Mevcut kapanış baskısını
-- değiştirmeden yalnız yeni ve açıkça kaydedilen seçimleri uygula.
ALTER TABLE "pos_payment_methods" ADD COLUMN "receipt_configured" BOOLEAN NOT NULL DEFAULT false;
