-- İlk gerçek satış bir kez bulunur ve saklanır; kutlama hesapta bir kez gösterilir.
ALTER TABLE "account_onboarding"
  ADD COLUMN "first_sale_at" TIMESTAMP(3),
  ADD COLUMN "first_sale_seen_at" TIMESTAMP(3);
