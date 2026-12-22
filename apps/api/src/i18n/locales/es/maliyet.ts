// Sunucu sözlüğü: ürün ve reçete maliyeti (es). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "Para ver el coste de la receta, necesita permiso para ver el valor del stock en todas las sucursales del informe.",
  "Ortalama adet maliyeti": "Coste medio por unidad",
  "Toplam maliyet": "Coste total",
  "Bunun ikramı": "De ello, invitaciones",
  "Maliyeti bilinen satış (KDV hariç)": "Ventas con coste conocido (sin IVA)",
  "Brüt kâr": "Beneficio bruto",
  "Kâr marjı": "Margen de beneficio",
  "Maliyeti bilinen kalem": "Líneas con coste conocido",
  "Maliyet durumu": "Estado del coste",
  "Reçete yok": "Sin receta",
  "Fiyatı olmayan malzeme var": "Hay un ingrediente sin precio",
  "KDV oranı yok": "Sin tipo de IVA",
  "Reçetesi izlenmiyor": "Receta sin seguimiento",
  "Ürün eşleşmemiş": "Producto sin vincular",
  "Para birimi farklı": "Moneda distinta",
  "Birden çok eksik": "Faltan varios datos",
  "Tam": "Completo",
  "Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "No se muestran las columnas de coste: necesita permiso para ver el valor de las existencias en todas las sucursales del informe.",
  "Maliyet için stok modülü açık olmalıdır.": "El módulo de existencias debe estar activo para ver el coste.",
  "Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.": "Las sucursales usan monedas distintas. Seleccione un solo negocio para ver el coste y el beneficio.",
  "Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.": "Coste estimado: último precio de compra en el día de la venta y receta actual. Líneas con coste conocido {bilinen}/{toplam}.",
  "Reçete maliyeti tahminidir: satış günündeki son alış fiyatı ve bugünkü reçeteyle hesaplanır. Reçetesi olmayan ya da maliyeti eksik ürünler \"maliyeti bilinen kalem\" sayısına girmez.": "El coste de receta es una estimación: usa el último precio de compra en el día de la venta y la receta actual. Los productos sin receta o con costes incompletos no cuentan como «líneas con coste conocido».",
  "Bu ürünün fiyat geçmişi var; stok birimi artık değiştirilemez. Gösterim birimini değiştirebilir ya da yeni ürün açabilirsiniz.": "Este producto tiene historial de precios; la unidad de stock ya no se puede cambiar. Puede cambiar la unidad de visualización o crear un producto nuevo.",
  "Bu ürünün fiyat geçmişi var; stok birimi değiştirilemez.": "Este producto tiene historial de precios; la unidad de stock no se puede cambiar.",
};

export default sozluk;
