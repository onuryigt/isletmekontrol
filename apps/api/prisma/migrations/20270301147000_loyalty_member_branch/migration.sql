-- Sadakat üyesinin açıldığı şube: "Yeni sadakat üyesi" hedefinde şube toplamı için.
-- Eski kayıtlar ve katılım bağlantısıyla gelen üyeler boş kalır (şubesi bilinmiyor).
ALTER TABLE "loyalty_members" ADD COLUMN "branch_id" UUID;

CREATE INDEX "loyalty_members_business_id_branch_id_created_at_idx" ON "loyalty_members"("business_id", "branch_id", "created_at");
