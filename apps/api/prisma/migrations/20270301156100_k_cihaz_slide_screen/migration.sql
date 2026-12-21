-- k-cihaz: slayt hangi ekranda döner (müşteri ekranı, kiosk ya da ikisi).
ALTER TABLE "pos_slides" ADD COLUMN "screen" TEXT NOT NULL DEFAULT 'PAY';
ALTER TABLE "pos_slides" ADD CONSTRAINT "pos_slides_screen_check" CHECK ("screen" IN ('PAY', 'KIOSK', 'BOTH'));
