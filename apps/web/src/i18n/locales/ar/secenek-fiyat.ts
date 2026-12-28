// Panel dili: ar sözlüğü, "secenek-fiyat" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad}: {sube} fiyatı': '{ad}: سعر {sube}',
  '{ad}: bu üründe en az': '{ad}: الحد الأدنى في هذا المنتج',
  '{ad}: bu üründe en çok': '{ad}: الحد الأقصى في هذا المنتج',
  '{ad}: bu üründe seçim sınırı': '{ad}: حد الاختيار في هذا المنتج',
  '{etiket}: çarpan': '{etiket}: المضاعف',
  '{grup}: şube fiyatları': '{grup}: أسعار الفروع',
  '{sube} ({adet} ayrı fiyat)': '{sube} (أسعار خاصة: {adet})',
  '{sube} şubesinin fiyatları kaydedildi.': 'تم حفظ أسعار فرع {sube}.',
  '0,001 ile {enCok} arasında, en çok üç ondalık yazın.': 'اكتب رقمًا بين 0.001 و{enCok} بثلاث خانات عشرية كحد أقصى.',
  'Ayrı fiyatı olan şube: {subeler}': 'الفروع ذات السعر الخاص: {subeler}',
  'Boşsa yalnız ek fiyat': 'إذا كان فارغًا يُطبَّق السعر الإضافي فقط',
  'Bu oranın KDV grubu yok; grup açılmadan yazar kasaya gönderilemez.': 'لا توجد مجموعة ضريبة لهذه النسبة؛ لا يمكن إرسالها إلى جهاز الدفع الضريبي قبل إنشاء مجموعة.',
  'Bu üründe ayrı sınır': 'حد خاص بهذا المنتج',
  'Çarpan {carpan}': 'المضاعف {carpan}',
  'En az 0 ile {sinir}, en çok 1 ile {sinir} arasında bir sayı olmalı.': 'يجب أن يكون الحد الأدنى بين 0 و{sinir} والحد الأقصى بين 1 و{sinir}.',
  'Fiyat: ürünün fiyatı × {carpan}, üstüne ek fiyat. ': 'السعر: سعر المنتج × {carpan} مضافًا إليه السعر الإضافي. ',
  'Fiyatını değiştirebileceğiniz şube yok.': 'لا يوجد فرع يمكنك تغيير أسعاره.',
  'Merkez: {fiyat}': 'المركز: {fiyat}',
  'Örn. 1,5': 'مثال: 1.5',
  'Reçete {carpan} ile çarpılır; bağlı stok malzemesi ayrıca bir kez düşer. Stok bağına reçetenin tamamını yazmayın.': 'تُضرب الوصفة في {carpan}؛ ويُخصم مكوّن المخزون المرتبط مرة واحدة إضافية. لا تكتب الوصفة كاملة في ارتباط المخزون.',
  'Reçete de {carpan} ile çarpılır.': 'تُضرب الوصفة أيضًا في {carpan}.',
  'Seçeneğin ek fiyatı şubeye göre değişebilir. Boş bıraktığınız seçenekte merkez fiyatı geçer; paket ya da QR fiyatı varsa orada o geçer.': 'يمكن أن يختلف السعر الإضافي للخيار حسب الفرع. الخيار المتروك فارغًا يستخدم سعر المركز؛ وإن وُجد سعر للتوصيل أو QR فهو المطبَّق هناك.',
  'Seçtiğiniz şube artık listede yok. Kaydedilmemiş fiyatlar silindi.': 'الفرع الذي اخترته لم يعد في القائمة. تم حذف الأسعار غير المحفوظة.',
  'Son değiştiren: {ad}': 'آخر تعديل بواسطة: {ad}',
  'Şube değişince kaydedilmemiş fiyatlar silinir.': 'عند تغيير الفرع تُحذف الأسعار غير المحفوظة.',
  'Şube fiyatlarını kaydet': 'حفظ أسعار الفرع',
  'Ürünün oranı': 'نسبة المنتج',
  'Yalnız bu üründe geçer. Boş kutuda grubun kendi sınırı kalır.': 'ينطبق على هذا المنتج فقط. الخانة الفارغة تُبقي حد المجموعة.',
};

export default dict;
