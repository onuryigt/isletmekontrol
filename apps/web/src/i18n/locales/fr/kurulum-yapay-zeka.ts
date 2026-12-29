// Panel dili: fr sözlüğü, "kurulum-yapay-zeka" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Deneme süresince ücretsizdir. Abone olurken tutarsanız şube başına aylık {tutar} + KDV.': 'Gratuit pendant l\'essai. Si vous le gardez à l\'abonnement : {tutar} + TVA par succursale et par mois.',
  'Menü fotoğrafından ürün taslağı çıkarır, satış ve stok sorularınızı yanıtlar.': 'Crée des brouillons de produits à partir d\'une photo du menu et répond à vos questions sur les ventes et le stock.',
  'Şimdilik istemiyorum': 'Pas maintenant',
  'Yapay zekâ açıldı.': 'L\'IA est activée.',
  'Yapay zekâ kapalı kaldı. İsterseniz Modüller sayfasından açarsınız.': 'L\'IA reste désactivée. Vous pouvez l\'activer depuis la page Modules.',
  'Yapay zekâ kullanmak ister misiniz?': 'Souhaitez-vous utiliser l\'IA ?',
  'Yapay zekâyı aç': 'Activer l\'IA',
};

export default dict;
