// Panel dili: de sözlüğü, "dil5" parçası (beşinci dil denetiminin açıkları, e-web). Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/16-dil-acik-kapatma.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '/menu ya da https://…': '/menu oder https://…',
  'E-postayla': 'Per E-Mail',
  'Fiş|yevmiye': 'Buchungen',
  'GG.AA.YYYY': 'TT.MM.JJJJ',
  'Kapattığınız dili seçmiş kişiler varsayılan dile döner.': 'Personen, die eine deaktivierte Sprache gewählt haben, wechseln zur Standardsprache.',
  'SS:DD': 'HH:MM',
  'https://… ya da /menu': 'https://… oder /menu',
  'koli': 'Karton',
};

export default dict;
