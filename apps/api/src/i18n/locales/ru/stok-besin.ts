// Sunucu sözlüğü: stok-besin (ru). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Uzunlukla ölçülen ürüne besin değeri girilmez.": "Для товара, измеряемого длиной, пищевая ценность не указывается.",
  "Besin değeri çok yüksek; {olcu} için olan değeri girin.": "Слишком большое значение; укажите пищевую ценность на {olcu}.",
  "Teslim alınan miktar siparişten fazla ve ürünün sapma sınırını aşıyor. Kontrol edip onaylayın.": "Полученное количество превышает заказ и допустимое отклонение товара. Проверьте и подтвердите.",
};

export default sozluk;
