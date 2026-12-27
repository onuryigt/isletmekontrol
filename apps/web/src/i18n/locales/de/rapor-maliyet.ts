// Panel dili: de sözlüğü, "rapor-maliyet" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Bestellungen ohne Satz: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Geben Sie einen Satz von 0 bis 100 mit höchstens zwei Nachkommastellen ein.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Vergleichen Sie auch Einträge mit derselben Bestellnummer.',
  'Başlangıç tarihi': 'Startdatum',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Leer lassen, um das heutige Datum der Filiale zu verwenden. Der neue Satz ergänzt fehlende Sätze bis zur nächsten Änderung. Gespeicherte Sätze bleiben erhalten.',
  'Bugünkü komisyon': 'Heutige Provision',
  'Eksik ürünleri incele ({gosterilen}/{toplam})': 'Produkte mit fehlenden Daten prüfen ({gosterilen}/{toplam})',
  'Hesap dışı ciro {tutar}': 'Nicht berücksichtigter Umsatz {tutar}',
  'Kâr hesabına yalnızca maliyeti bilinen satışlar girer.': 'Der Gewinn berücksichtigt nur Verkäufe mit bekannten Kosten.',
  'KDV oranı yok': 'MwSt.-Satz fehlt',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Bei provisionsfreien Bestellungen 0 eingeben. Bei unbekanntem Satz werden Nettoumsatz und Gewinn nicht berechnet.',
  'Komisyon geçmişi ve planlanan oranlar': 'Provisionsverlauf und geplante Sätze',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Provision gespeichert. Fehlende Sätze für {n} Bestellungen ergänzt.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Provisionssatz fehlt. Prüfen Sie die Einstellungen für den Zeitraum.',
  'Komisyonu kaydet': 'Provision speichern',
  'Maliyet bilgisi bu raporda sunulmuyor.': 'Dieser Bericht enthält keine Kosten.',
  'Maliyet hesaplanamadı': 'Kosten nicht berechenbar',
  'Maliyet için stok modülü açık olmalıdır.': 'Für die Kosten muss das Lagermodul eingeschaltet sein.',
  'Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.': 'Kostenspalten werden nicht angezeigt: Sie benötigen in allen Filialen des Berichts die Berechtigung, den Lagerwert zu sehen.',
  'Maliyet ve kâr': 'Kosten und Gewinn',
  'Oran girilmedi': 'Kein Satz angegeben',
  'Oranı bilinmiyor olarak işaretle': 'Satz als unbekannt markieren',
  'Örn. 12,75': 'Z. B. 12,75',
  'Para birimi farklı': 'Abweichende Währung',
  'Rapordaki işletme reçete listesinde bulunamadı.': 'Der Betrieb aus dem Bericht ist in der Rezeptliste nicht verfügbar.',
  'Reçetesi izlenmiyor': 'Rezeptverfolgung deaktiviert',
  'Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.': 'Die Filialen haben unterschiedliche Währungen. Wählen Sie ein einzelnes Unternehmen, um Kosten und Gewinn zu sehen.',
  'Tahmini maliyet: her işletmenin kendi maliyet yöntemi ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Geschätzte Kosten: eigene Kostenmethode jedes Betriebs und heutiges Rezept. Zutaten ohne Durchschnitt: {yedek}. Positionen mit bekannten Kosten {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama (şubenin kendi alışları) ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Geschätzte Kosten: gewichteter Durchschnitt am Verkaufstag (eigene Einkäufe der Filiale) und heutiges Rezept. Zutaten ohne Durchschnitt: {yedek}. Positionen mit bekannten Kosten {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Geschätzte Kosten: gewichteter Durchschnitt am Verkaufstag und heutiges Rezept. Zutaten ohne Durchschnitt: {yedek}. Positionen mit bekannten Kosten {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı (şubenin kendi alışları) ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Geschätzte Kosten: letzter Einkaufspreis am Verkaufstag (eigene Einkäufe der Filiale) und heutiges Rezept. Positionen mit bekannten Kosten {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Geschätzte Kosten: letzter Einkaufspreis am Verkaufstag und heutiges Rezept. Positionen mit bekannten Kosten {bilinen}/{toplam}.',
  'Ürün eşleşmemiş': 'Produkt nicht zugeordnet',
  'Yeni komisyon (%)': 'Neue Provision (%)',
};

export default dict;
