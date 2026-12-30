-- Slayt QR menünün üstünde afiş olarak da gösterilebilir.
ALTER TABLE "pos_slides"
  DROP CONSTRAINT "pos_slides_screen_check",
  ADD CONSTRAINT "pos_slides_screen_check" CHECK ("screen" IN ('PAY', 'KIOSK', 'BOTH', 'QR')) NOT VALID;
