-- D1a ikinci tur: F4 (kalem işlemleri) ve F6 (adisyon işlemleri) POS-4'e, F2 aramaya ayrıldı.
UPDATE "pos_payment_methods" SET "shortcut" = NULL WHERE "shortcut" IN ('F2', 'F4', 'F6');
ALTER TABLE "pos_payment_methods" DROP CONSTRAINT "pos_payment_methods_shortcut_check";
ALTER TABLE "pos_payment_methods" ADD CONSTRAINT "pos_payment_methods_shortcut_check"
  CHECK ("shortcut" IS NULL OR "shortcut" IN ('F1', 'F3', 'F5', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'));
