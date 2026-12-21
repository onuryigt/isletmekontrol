// Panel dili: ru sözlüğü, "dil5" parçası (beşinci dil denetiminin açıkları, e-web). Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/16-dil-acik-kapatma.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '/menu ya da https://…': '/menu или https://…',
  'E-postayla': 'По эл. почте',
  'Fiş|yevmiye': 'Проводки',
  'GG.AA.YYYY': 'ДД.ММ.ГГГГ',
  'Kapattığınız dili seçmiş kişiler varsayılan dile döner.': 'Пользователи, выбравшие отключённый язык, переключаются на язык по умолчанию.',
  'SS:DD': 'ЧЧ:ММ',
  'https://… ya da /menu': 'https://… или /menu',
  'koli': 'кор.',
};

export default dict;
