-- Alınmış ödemeyi silmede ikinci onay: iade sınırı onay yetkisi olan kişiye de uygulanır.
-- Varsayılan açık; ayar kaydı olmayan işletmede de açık sayılır.
ALTER TABLE "pos_ops_policies" ADD COLUMN "payment_void_approval" BOOLEAN NOT NULL DEFAULT true;
