-- Uygulandığı andaki yüzde indirimi sınırı, sepet değişse de korunur.
ALTER TABLE "pos_tickets" ADD COLUMN "discount_max_amount" INTEGER;
ALTER TABLE "pos_ticket_lines" ADD COLUMN "discount_max_amount" INTEGER;
