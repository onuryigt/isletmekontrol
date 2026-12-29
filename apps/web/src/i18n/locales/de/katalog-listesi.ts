// Panel dili: de sözlüğü, "katalog-listesi" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} kaydedildi.': '{ad} gespeichert.',
  '{adet} ürüne uygulandı: {degisim}. Kaydetmeden geçerli olmaz.': 'Auf {adet} Artikel angewendet: {degisim}. Gilt erst nach dem Speichern.',
  '{adet} ürünün fiyatı sıfıra ya da altına ineceği için değişmedi: {urunler}': '{adet} Preise blieben unverändert, weil sie auf null oder darunter fallen würden: {urunler}',
  '{dk} dk': '{dk} Min.',
  '5 ya da -2,50': '5 oder -2,50',
  'Aramadayken ya da süzerken sıralama kapalı.': 'Beim Suchen oder Filtern ist das Sortieren aus.',
  'Barkod {kod}': 'Barcode {kod}',
  'Değişiklik türü': 'Art der Änderung',
  'Gecelik satılan': 'Pro Nacht verkauft',
  'Hazırlama': 'Zubereitung',
  'KDV bileşenlerden': 'MwSt. aus den Bestandteilen',
  'Kilogramla satılan': 'Nach Kilogramm verkauft',
  'Kod {kod}': 'Code {kod}',
  'Listelenen {adet} ürünü seç': 'Die {adet} angezeigten Produkte auswählen',
  'Reçeteli ve reçetesiz': 'Mit und ohne Rezept',
  'Reçetesi var': 'Mit Rezept',
  'Satışa açık': 'Im Verkauf',
  'Seçili ürünlerin fiyatını değiştir': 'Preis der ausgewählten Produkte ändern',
  'Son 30 günün satışı': 'Verkauf der letzten 30 Tage',
  'Süzgeçler ({adet})': 'Filter ({adet})',
  'Tek ürün': 'Einzelprodukt',
  'Ürün türü': 'Produktart',
  'Yüzde (%)': 'Prozent (%)',
};

export default dict;
