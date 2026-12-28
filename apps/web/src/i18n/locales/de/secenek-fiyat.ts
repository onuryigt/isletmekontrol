// Panel dili: de sözlüğü, "secenek-fiyat" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad}: {sube} fiyatı': '{ad}: Preis für {sube}',
  '{ad}: bu üründe en az': '{ad}: Minimum für dieses Produkt',
  '{ad}: bu üründe en çok': '{ad}: Maximum für dieses Produkt',
  '{ad}: bu üründe seçim sınırı': '{ad}: Auswahllimit für dieses Produkt',
  '{etiket}: çarpan': '{etiket}: Multiplikator',
  '{grup}: şube fiyatları': '{grup}: Filialpreise',
  '{sube} ({adet} ayrı fiyat)': '{sube} (eigene Preise: {adet})',
  '{sube} şubesinin fiyatları kaydedildi.': 'Preise für {sube} gespeichert.',
  '0,001 ile {enCok} arasında, en çok üç ondalık yazın.': 'Geben Sie eine Zahl zwischen 0,001 und {enCok} mit höchstens drei Nachkommastellen ein.',
  'Ayrı fiyatı olan şube: {subeler}': 'Filialen mit eigenem Preis: {subeler}',
  'Boşsa yalnız ek fiyat': 'Leer: nur der Aufpreis gilt',
  'Bu oranın KDV grubu yok; grup açılmadan yazar kasaya gönderilemez.': 'Für diesen Satz gibt es keine MwSt.-Gruppe; ohne Gruppe kann er nicht an das Kassengerät gesendet werden.',
  'Bu üründe ayrı sınır': 'Eigenes Limit für dieses Produkt',
  'Çarpan {carpan}': 'Multiplikator {carpan}',
  'En az 0 ile {sinir}, en çok 1 ile {sinir} arasında bir sayı olmalı.': 'Das Minimum muss zwischen 0 und {sinir} liegen, das Maximum zwischen 1 und {sinir}.',
  'Fiyat: ürünün fiyatı × {carpan}, üstüne ek fiyat. ': 'Preis: Produktpreis × {carpan}, zuzüglich Aufpreis. ',
  'Fiyatını değiştirebileceğiniz şube yok.': 'Es gibt keine Filiale, deren Preise Sie ändern können.',
  'Merkez: {fiyat}': 'Zentrale: {fiyat}',
  'Örn. 1,5': 'Z. B. 1,5',
  'Reçete {carpan} ile çarpılır; bağlı stok malzemesi ayrıca bir kez düşer. Stok bağına reçetenin tamamını yazmayın.': 'Das Rezept wird mit {carpan} multipliziert; die verknüpfte Lagerzutat wird zusätzlich einmal abgebucht. Tragen Sie in der Lagerverknüpfung nicht das ganze Rezept ein.',
  'Reçete de {carpan} ile çarpılır.': 'Auch das Rezept wird mit {carpan} multipliziert.',
  'Seçeneğin ek fiyatı şubeye göre değişebilir. Boş bıraktığınız seçenekte merkez fiyatı geçer; paket ya da QR fiyatı varsa orada o geçer.': 'Der Aufpreis einer Option kann je Filiale abweichen. Bei leeren Optionen gilt der Preis der Zentrale; gibt es einen Liefer- oder QR-Preis, gilt dort dieser.',
  'Seçtiğiniz şube artık listede yok. Kaydedilmemiş fiyatlar silindi.': 'Die gewählte Filiale ist nicht mehr in der Liste. Nicht gespeicherte Preise wurden verworfen.',
  'Son değiştiren: {ad}': 'Zuletzt geändert von: {ad}',
  'Şube değişince kaydedilmemiş fiyatlar silinir.': 'Beim Wechsel der Filiale werden nicht gespeicherte Preise verworfen.',
  'Şube fiyatlarını kaydet': 'Filialpreise speichern',
  'Ürünün oranı': 'Satz des Produkts',
  'Yalnız bu üründe geçer. Boş kutuda grubun kendi sınırı kalır.': 'Gilt nur für dieses Produkt. Ein leeres Feld behält das Limit der Gruppe.',
};

export default dict;
