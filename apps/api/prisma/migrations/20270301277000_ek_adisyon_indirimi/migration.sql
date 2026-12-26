-- Adisyona art arda eklenen indirimler: ilki discount_* sütunlarında, sonrakiler burada sırayla durur.
ALTER TABLE "pos_tickets" ADD COLUMN "extra_discounts" JSONB NOT NULL DEFAULT '[]';
