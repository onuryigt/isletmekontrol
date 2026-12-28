// Panel dili: ar sözlüğü, "satis-saati" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Bu saatlerin dışında ürün kasada satılamaz (ör. kahvaltı tabağı 07:00–11:00). Şubenin saati geçerlidir; 22:00–02:00 gibi gece yarısını aşan aralık da olur.': 'لا يمكن بيع المنتج في الصندوق خارج هذه الساعات (مثل طبق الفطور 07:00–11:00). يُعتمد توقيت الفرع، ويمكن أن يتجاوز النطاق منتصف الليل مثل 22:00–02:00.',
  'Bu tutar listede var.': 'هذا المبلغ موجود في القائمة.',
  'Hazır yükleme tutarları': 'مبالغ الشحن الجاهزة',
  'Kasada müşteri hesabına QR ile bakiye yüklerken çıkan düğmeler. En çok 6 tutar; boşsa düğme çıkmaz.': 'الأزرار التي تظهر في الصندوق عند شحن حساب العميل عبر QR. 6 مبالغ كحد أقصى؛ وإن كانت القائمة فارغة فلا تظهر أزرار.',
  'Önceden seçili yükleme tutarı': 'مبلغ الشحن المحدد مسبقًا',
  'Satıldığı günler (seçilmezse her gün)': 'أيام البيع (كل يوم إن لم يُحدَّد شيء)',
  'Satış başlangıcı': 'بداية البيع',
  'Satış başlangıcını ve bitişini birlikte, birbirinden farklı yazın.': 'أدخل بداية البيع ونهايته معًا، على أن تكونا مختلفتين.',
  'Satış bitişi': 'نهاية البيع',
  'Satış saatini ya da en az bir günü seçin.': 'اختر ساعات البيع أو يومًا واحدًا على الأقل.',
  'Satış saatleri': 'ساعات البيع',
  'Yalnız belirli saat ve günlerde sat': 'البيع في ساعات وأيام محددة فقط',
  'Yükleme kutusu bu tutarla açılır; kasiyer değiştirebilir.': 'يُفتح مربع الشحن بهذا المبلغ، ويمكن للكاشير تغييره.',
  'Yükleme tutarı 0,01 ile 10.000.000 arasında olmalı.': 'يجب أن يكون مبلغ الشحن بين 0.01 و10,000,000.',
};

export default dict;
