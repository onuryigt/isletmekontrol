-- Kioskta müşterinin seçtiği sipariş türü (DINE_IN: burada ye, TAKEAWAY: paket).
-- Yeni ve boş bırakılabilir sütun: eski kayıtlar ve masadaki QR istekleri boş kalır,
-- önceki API sürümü sütunu bilmeden yazmayı sürdürür.
ALTER TABLE "pos_qr_requests" ADD COLUMN "order_type" TEXT;
