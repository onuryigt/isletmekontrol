-- İkinci tur (cari2, madde 14): gelen ticari e-faturaya kabul / ret yanıtı ve geri alma.
-- Yeni tablo yok; var olan "incoming_einvoices" tablosunun RLS politikası yeni sütunları da kapsar.

CREATE TYPE "IncomingEInvoiceResponse" AS ENUM ('NONE', 'ACCEPTED', 'REJECTED');

ALTER TABLE "incoming_einvoices"
    ADD COLUMN "response_status" "IncomingEInvoiceResponse" NOT NULL DEFAULT 'NONE',
    ADD COLUMN "responded_at" TIMESTAMP(3),
    ADD COLUMN "responded_by_id" UUID,
    ADD COLUMN "responded_by_name" TEXT,
    ADD COLUMN "response_note" TEXT,
    ADD COLUMN "response_sent" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "response_sent_at" TIMESTAMP(3),
    ADD COLUMN "response_provider" TEXT,
    ADD COLUMN "response_reference" TEXT,
    ADD COLUMN "response_error" TEXT;

CREATE INDEX "incoming_einvoices_business_id_response_status_idx" ON "incoming_einvoices"("business_id", "response_status");
