// Panel dili: de sözlüğü, "ornek-menu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} · {n} ürün': '{ad} · {n} Produkte',
  '{ad} fiyatı (TL)': 'Preis für {ad} (TL)',
  '{n} ürün eklendi.': '{n} Produkte hinzugefügt.',
  '{n} ürün satışa açıldı.': '{n} Produkte sind jetzt im Verkauf.',
  '{n} ürün satışa kapalı bekliyor. Fiyatını yazıp ürün kartından satışa açın.': '{n} Produkte sind noch nicht im Verkauf. Preis eintragen und auf der Produktkarte freigeben.',
  '{n} ürünü ekle': '{n} Produkte hinzufügen',
  'Bu örnekten eklenecek ürün kalmadı.': 'Aus dieser Vorlage gibt es keine weiteren Produkte hinzuzufügen.',
  'Fiyatı yazılan ürünler satışa açılıyor…': 'Produkte mit Preis werden zum Verkauf freigegeben…',
  'Fiyatını yazdığım ürünleri hemen satışa aç ({n})': 'Produkte mit eingetragenem Preis sofort verkaufen ({n})',
  'İşletme türü': 'Betriebsart',
  'Örnek menüyle başla': 'Mit einer Beispielkarte beginnen',
  'Ürün adları hazır gelir; istemediğinizi çıkarın, fiyatları siz yazın.': 'Die Produktnamen sind vorbereitet. Entfernen Sie, was Sie nicht brauchen, und tragen Sie Ihre Preise ein.',
  'Ürünler eklendi ama satışa açılamadı.': 'Die Produkte wurden hinzugefügt, konnten aber nicht zum Verkauf freigegeben werden.',
};

export default dict;
