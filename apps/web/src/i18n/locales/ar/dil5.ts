// Panel dili: ar sözlüğü, "dil5" parçası (beşinci dil denetiminin açıkları, e-web). Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/16-dil-acik-kapatma.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '/menu ya da https://…': '/menu أو https://…',
  'E-postayla': 'عبر البريد الإلكتروني',
  'Fiş|yevmiye': 'القيود',
  'GG.AA.YYYY': 'يوم.شهر.سنة',
  'Kapattığınız dili seçmiş kişiler varsayılan dile döner.': 'الأشخاص الذين اختاروا لغة تقوم بإيقافها يعودون إلى اللغة الافتراضية.',
  'SS:DD': 'ساعة:دقيقة',
  'https://… ya da /menu': 'https://… أو /menu',
  'koli': 'كرتونة',
};

export default dict;
