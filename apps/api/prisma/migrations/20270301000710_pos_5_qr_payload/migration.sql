-- POS-5: banka QR ödemesinde terminalin verdiği QR içeriği.
ALTER TABLE "pos_ticket_payments" ADD COLUMN "qr_payload" TEXT;
