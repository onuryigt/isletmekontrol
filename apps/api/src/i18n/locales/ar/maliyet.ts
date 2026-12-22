// Sunucu sözlüğü: ürün ve reçete maliyeti (ar). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "لرؤية تكلفة الوصفة، تحتاجون إلى صلاحية عرض قيمة المخزون في جميع فروع التقرير.",
  "Ortalama adet maliyeti": "متوسط تكلفة الوحدة",
  "Toplam maliyet": "إجمالي التكلفة",
  "Bunun ikramı": "منها الضيافة",
  "Maliyeti bilinen satış (KDV hariç)": "المبيعات معروفة التكلفة (دون ضريبة القيمة المضافة)",
  "Brüt kâr": "الربح الإجمالي",
  "Kâr marjı": "هامش الربح",
  "Maliyeti bilinen kalem": "البنود معروفة التكلفة",
  "Maliyet durumu": "حالة التكلفة",
  "Reçete yok": "لا توجد وصفة",
  "Fiyatı olmayan malzeme var": "يوجد مكوّن بلا سعر",
  "KDV oranı yok": "لا توجد نسبة ضريبة",
  "Reçetesi izlenmiyor": "الوصفة غير متابَعة",
  "Ürün eşleşmemiş": "المنتج غير مطابَق",
  "Para birimi farklı": "عملة مختلفة",
  "Birden çok eksik": "عدة بيانات ناقصة",
  "Tam": "مكتملة",
  "Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "لم تُعرض أعمدة التكلفة: يلزم إذن رؤية قيمة المخزون في جميع فروع التقرير.",
  "Maliyet için stok modülü açık olmalıdır.": "يجب تفعيل وحدة المخزون لعرض التكلفة.",
  "Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.": "عملات الفروع مختلفة. اختر نشاطًا واحدًا لرؤية التكلفة والربح.",
  "Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.": "تكلفة تقديرية: آخر سعر شراء في يوم البيع ووصفة اليوم. البنود معروفة التكلفة {bilinen}/{toplam}.",
  "Reçete maliyeti tahminidir: satış günündeki son alış fiyatı ve bugünkü reçeteyle hesaplanır. Reçetesi olmayan ya da maliyeti eksik ürünler \"maliyeti bilinen kalem\" sayısına girmez.": "تكلفة الوصفة تقديرية: تُحسب بآخر سعر شراء في يوم البيع وبوصفة اليوم. المنتجات التي لا وصفة لها أو تكلفتها ناقصة لا تدخل في عدد «البنود معروفة التكلفة».",
  "Bu ürünün fiyat geçmişi var; stok birimi artık değiştirilemez. Gösterim birimini değiştirebilir ya da yeni ürün açabilirsiniz.": "لهذا المنتج سجل أسعار؛ لم يعد بالإمكان تغيير وحدة المخزون. يمكنكم تغيير وحدة العرض أو إنشاء منتج جديد.",
  "Bu ürünün fiyat geçmişi var; stok birimi değiştirilemez.": "لهذا المنتج سجل أسعار؛ لا يمكن تغيير وحدة المخزون.",
};

export default sozluk;
