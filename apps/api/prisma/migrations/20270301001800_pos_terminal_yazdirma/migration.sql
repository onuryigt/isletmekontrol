-- Boş değerler eski şube davranışını korur.
ALTER TABLE "pos_terminals"
  ADD COLUMN "bill_printer_id" UUID,
  ADD COLUMN "print_bridge_id" UUID,
  ADD COLUMN "payment_drawer_enabled" BOOLEAN NOT NULL DEFAULT true;
