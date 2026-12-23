-- Büyük iadede ikinci onay: iade kuralı onay yetkisi olan kişiye de uygulanır.
-- Varsayılan açık; ayar kaydı olmayan işletmede de açık sayılır.
ALTER TABLE "pos_ops_policies" ADD COLUMN "refund_second_approval" BOOLEAN NOT NULL DEFAULT true;
