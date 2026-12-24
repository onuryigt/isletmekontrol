-- Hazırlanan sevkiyat: transfer kaydı açılır, stok gönderilince düşer. Yalnız ekler.
-- Yeni değer aynı işlemde kullanılamaz; sütunlar sonraki geçiştedir.
ALTER TYPE "StockTransferStatus" ADD VALUE IF NOT EXISTS 'PREPARING' BEFORE 'IN_TRANSIT';
