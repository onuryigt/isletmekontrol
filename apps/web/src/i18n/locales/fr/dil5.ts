// Panel dili: fr sözlüğü, "dil5" parçası (beşinci dil denetiminin açıkları, e-web). Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/16-dil-acik-kapatma.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '/menu ya da https://…': '/menu ou https://…',
  'E-postayla': 'Par e-mail',
  'Fiş|yevmiye': 'Écritures',
  'GG.AA.YYYY': 'JJ.MM.AAAA',
  'Kapattığınız dili seçmiş kişiler varsayılan dile döner.': 'Les personnes ayant choisi une langue désactivée repassent à la langue par défaut.',
  'SS:DD': 'HH:MM',
  'https://… ya da /menu': 'https://… ou /menu',
  'koli': 'carton',
};

export default dict;
