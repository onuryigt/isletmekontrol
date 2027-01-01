-- QR menü açılışının hangi masanın karekodundan geldiği; şube menüsünde ve eski kayıtta boş.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "pos_qr_visits" ADD COLUMN "table_id" UUID;
