-- İşletme bilgileri: vergi levhası dosyası (logo ile aynı düzen; tablo zaten RLS altında).
ALTER TABLE "businesses"
  ADD COLUMN "tax_certificate_key" TEXT,
  ADD COLUMN "tax_certificate_mime" TEXT,
  ADD COLUMN "tax_certificate_updated_at" TIMESTAMP(3);

ALTER TABLE "businesses"
  ADD CONSTRAINT "businesses_tax_certificate_mime_check"
  CHECK ("tax_certificate_mime" IS NULL OR "tax_certificate_mime" IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp'));
