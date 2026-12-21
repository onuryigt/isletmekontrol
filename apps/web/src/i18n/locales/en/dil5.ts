// Panel dili: en sözlüğü, "dil5" parçası (beşinci dil denetiminin açıkları, e-web). Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/16-dil-acik-kapatma.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '/menu ya da https://…': '/menu or https://…',
  'E-postayla': 'By email',
  'Fiş|yevmiye': 'Entries',
  'GG.AA.YYYY': 'DD.MM.YYYY',
  'Kapattığınız dili seçmiş kişiler varsayılan dile döner.': 'People who chose a language you turn off switch back to the default language.',
  'SS:DD': 'HH:MM',
  'https://… ya da /menu': 'https://… or /menu',
  'koli': 'box',
};

export default dict;
