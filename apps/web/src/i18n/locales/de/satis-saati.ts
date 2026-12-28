// Panel dili: de sözlüğü, "satis-saati" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Bu saatlerin dışında ürün kasada satılamaz (ör. kahvaltı tabağı 07:00–11:00). Şubenin saati geçerlidir; 22:00–02:00 gibi gece yarısını aşan aralık da olur.': 'Außerhalb dieser Zeiten kann der Artikel an der Kasse nicht verkauft werden (z. B. Frühstücksteller 07:00–11:00). Es gilt die Ortszeit der Filiale; auch Zeiträume über Mitternacht wie 22:00–02:00 sind möglich.',
  'Satıldığı günler (seçilmezse her gün)': 'Verkaufstage (ohne Auswahl jeden Tag)',
  'Satış başlangıcı': 'Verkaufsbeginn',
  'Satış başlangıcını ve bitişini birlikte, birbirinden farklı yazın.': 'Geben Sie Verkaufsbeginn und Verkaufsende zusammen und unterschiedlich ein.',
  'Satış bitişi': 'Verkaufsende',
  'Satış saatini ya da en az bir günü seçin.': 'Wählen Sie Verkaufszeiten oder mindestens einen Tag.',
  'Satış saatleri': 'Verkaufszeiten',
  'Yalnız belirli saat ve günlerde sat': 'Nur zu bestimmten Zeiten und Tagen verkaufen',
};

export default dict;
