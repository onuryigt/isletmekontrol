// Panel dili: es sözlüğü, "dil5" parçası (beşinci dil denetiminin açıkları, e-web). Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/16-dil-acik-kapatma.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '/menu ya da https://…': '/menu o https://…',
  'E-postayla': 'Por correo electrónico',
  'Fiş|yevmiye': 'Asientos',
  'GG.AA.YYYY': 'DD.MM.AAAA',
  'Kapattığınız dili seçmiş kişiler varsayılan dile döner.': 'Las personas que eligieron un idioma desactivado vuelven al idioma predeterminado.',
  'SS:DD': 'HH:MM',
  'https://… ya da /menu': 'https://… o /menu',
  'koli': 'caja',
};

export default dict;
