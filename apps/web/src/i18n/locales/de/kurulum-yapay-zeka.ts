// Panel dili: de sözlüğü, "kurulum-yapay-zeka" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Deneme süresince ücretsizdir. Abone olurken tutarsanız şube başına aylık {tutar} + KDV.': 'Während der Testphase kostenlos. Wenn Sie es im Abo behalten: {tutar} + MwSt. pro Filiale und Monat.',
  'Menü fotoğrafından ürün taslağı çıkarır, satış ve stok sorularınızı yanıtlar.': 'Erstellt Produktentwürfe aus einem Menüfoto und beantwortet Fragen zu Verkauf und Lager.',
  'Şimdilik istemiyorum': 'Jetzt nicht',
  'Yapay zekâ açıldı.': 'KI ist eingeschaltet.',
  'Yapay zekâ kapalı kaldı. İsterseniz Modüller sayfasından açarsınız.': 'KI bleibt ausgeschaltet. Sie können sie auf der Seite Module einschalten.',
  'Yapay zekâ kullanmak ister misiniz?': 'Möchten Sie KI nutzen?',
  'Yapay zekâyı aç': 'KI einschalten',
};

export default dict;
