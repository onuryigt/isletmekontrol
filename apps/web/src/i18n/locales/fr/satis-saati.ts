// Panel dili: fr sözlüğü, "satis-saati" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Bu saatlerin dışında ürün kasada satılamaz (ör. kahvaltı tabağı 07:00–11:00). Şubenin saati geçerlidir; 22:00–02:00 gibi gece yarısını aşan aralık da olur.': 'En dehors de ces horaires, l’article ne peut pas être vendu en caisse (ex. assiette petit-déjeuner 07:00–11:00). L’heure de l’établissement s’applique ; une plage passant minuit, comme 22:00–02:00, est possible.',
  'Satıldığı günler (seçilmezse her gün)': 'Jours de vente (tous les jours si aucun choisi)',
  'Satış başlangıcı': 'Début de vente',
  'Satış başlangıcını ve bitişini birlikte, birbirinden farklı yazın.': 'Saisissez le début et la fin de vente, avec deux heures différentes.',
  'Satış bitişi': 'Fin de vente',
  'Satış saatini ya da en az bir günü seçin.': 'Choisissez des horaires de vente ou au moins un jour.',
  'Satış saatleri': 'Horaires de vente',
  'Yalnız belirli saat ve günlerde sat': 'Vendre uniquement à certains horaires et jours',
};

export default dict;
