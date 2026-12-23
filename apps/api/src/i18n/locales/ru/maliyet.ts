// Sunucu sözlüğü: ürün ve reçete maliyeti (ru). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "Чтобы видеть себестоимость рецепта, нужно право просмотра стоимости запасов во всех филиалах отчёта.",
  "Ortalama adet maliyeti": "Средняя себестоимость единицы",
  "Toplam maliyet": "Общая себестоимость",
  "Bunun ikramı": "Из них угощения",
  "Maliyeti bilinen satış (KDV hariç)": "Продажи с известной себестоимостью (без НДС)",
  "Brüt kâr": "Валовая прибыль",
  "Kâr marjı": "Маржа прибыли",
  "Maliyeti bilinen kalem": "Позиции с известной себестоимостью",
  "Maliyet durumu": "Состояние себестоимости",
  "Reçete yok": "Нет рецепта",
  "Fiyatı olmayan malzeme var": "У ингредиента нет цены",
  "KDV oranı yok": "Нет ставки НДС",
  "Reçetesi izlenmiyor": "Рецепт не отслеживается",
  "Ürün eşleşmemiş": "Товар не сопоставлен",
  "Para birimi farklı": "Другая валюта",
  "Birden çok eksik": "Не хватает нескольких данных",
  "Tam": "Полностью",
  "Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "Столбцы себестоимости не показаны: нужно право видеть стоимость запасов во всех филиалах отчёта.",
  "Maliyet için stok modülü açık olmalıdır.": "Чтобы видеть себестоимость, модуль склада должен быть включён.",
  "Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.": "У филиалов разные валюты. Чтобы увидеть себестоимость и прибыль, выберите одно предприятие.",
  "Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.": "Оценочная себестоимость: последняя закупочная цена на день продажи и сегодняшний рецепт. Позиции с известной себестоимостью {bilinen}/{toplam}.",
  "Reçete maliyeti tahminidir: satış günündeki son alış fiyatı ve bugünkü reçeteyle hesaplanır. Reçetesi olmayan ya da maliyeti eksik ürünler \"maliyeti bilinen kalem\" sayısına girmez.": "Себестоимость по рецепту — оценка: берётся последняя закупочная цена на день продажи и сегодняшний рецепт. Товары без рецепта или с неполной себестоимостью не входят в число «позиций с известной себестоимостью».",
  "Bu ürünün fiyat geçmişi var; stok birimi artık değiştirilemez. Gösterim birimini değiştirebilir ya da yeni ürün açabilirsiniz.": "У этого товара есть история цен; складскую единицу больше нельзя изменить. Вы можете изменить единицу отображения или создать новый товар.",
  "Bu ürünün fiyat geçmişi var; stok birimi değiştirilemez.": "У этого товара есть история цен; складскую единицу нельзя изменить.",
};

export default sozluk;
