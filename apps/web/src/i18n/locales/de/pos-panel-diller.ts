// Panel dili: de sözlüğü, "pos-panel-diller" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Almanca': 'Deutsch',
  'Arapça': 'Arabisch',
  'Fransızca': 'Französisch',
};

export default dict;
