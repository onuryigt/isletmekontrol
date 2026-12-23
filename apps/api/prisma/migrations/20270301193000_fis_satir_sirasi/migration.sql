-- Fiş satırının sırası. Satır sonradan güncellenince (kategori ya da personel eşlemesi)
-- veritabanı onu başka yerde tutar; sıra saklanmazsa fişteki ürünler yer değiştirir.
-- Eski satırların sırası bilinmez, boş kalır ve bugünkü gibi okunur.
ALTER TABLE "sale_items" ADD COLUMN "line_no" INTEGER;
