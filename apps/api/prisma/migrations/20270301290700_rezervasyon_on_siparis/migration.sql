-- Misafirin rezervasyonunda önceden seçtiği ürünler ve sayfanın bu ayarı. Boş bırakılabilir; eski sürüm okumaz ve yazmaz.
SET LOCAL lock_timeout = '5s';

ALTER TABLE pos_reservation_pages ADD COLUMN preorder BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE pos_reservations ADD COLUMN preorder JSONB;
