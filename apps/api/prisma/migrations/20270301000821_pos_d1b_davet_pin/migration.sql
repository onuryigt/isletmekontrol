-- D1b (A·P-129, §7.1): davette satış ekranı PIN'i. Yalnız özet saklanır;
-- davet kabul edilince kişinin PIN'i olur.
ALTER TABLE "invitations" ADD COLUMN "pos_pin_hash" TEXT;
