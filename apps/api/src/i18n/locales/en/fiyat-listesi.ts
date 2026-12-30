const sozluk: Record<string, string> = {
  "Satırda ürün adı, kodu ya da barkodu yok.": "The row has no product name, code or barcode.",
  "Bu ürüne ait stok kartı bulunamadı. {ad} olabilir: satıra {kod} stok kodunu yazın.": "No stock card found for this product. It may be {ad}: enter stock code {kod} in the row.",
  "Bu ürüne ait stok kartı bulunamadı. Stok kodunu ya da barkodunu yazın.": "No stock card found for this product. Enter its stock code or barcode.",
  "Bu ürün arşivde. Önce arşivden geri alın.": "This product is archived. Restore it first.",
  "Dosyadaki adı: {ad}.": "Name in the file: {ad}.",
  "Fiyat yazılmamış.": "No price entered.",
  "Birim fiyat sıfırdan büyük bir sayı olmalı.": "The unit price must be a number greater than zero.",
  "Bu ürün dosyada {satir}. satırda da var.": "This product is also in row {satir} of the file.",
  "\"{birim}\" adında ya da kısaltmasında bir stok birimi yok.": "There is no stock unit named or abbreviated \"{birim}\".",
  "\"{birim}\" bu ürünün birimine çevrilemez.": "\"{birim}\" cannot be converted to this product's unit.",
  "Not en çok 300 karakter olabilir.": "The note can have at most 300 characters.",
  "Geçerli fiyatla aynı: {fiyat}.": "Same as the current price: {fiyat}.",
  "{eski} yerine {yeni}.": "{yeni} instead of {eski}.",
  "Fiyat listesi": "Price list",
};
export default sozluk;
