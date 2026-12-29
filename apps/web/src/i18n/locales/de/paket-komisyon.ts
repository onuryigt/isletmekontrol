// Panel dili: de sözlüğü, "paket-komisyon" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Bestellungen ohne Satz: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Geben Sie einen Satz von 0 bis 100 mit höchstens zwei Nachkommastellen ein.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Vergleichen Sie auch Einträge mit derselben Bestellnummer.',
  'Başlangıç tarihi': 'Startdatum',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Leer lassen, um das heutige Datum der Filiale zu verwenden. Der neue Satz ergänzt fehlende Sätze bis zur nächsten Änderung. Gespeicherte Sätze bleiben erhalten.',
  'Bugünkü komisyon': 'Heutige Provision',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Bei provisionsfreien Bestellungen 0 eingeben. Bei unbekanntem Satz werden Nettoumsatz und Gewinn nicht berechnet.',
  'Komisyon geçmişi ve planlanan oranlar': 'Provisionsverlauf und geplante Sätze',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Provision gespeichert. Fehlende Sätze für {n} Bestellungen ergänzt.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Provisionssatz fehlt. Prüfen Sie die Einstellungen für den Zeitraum.',
  'Komisyonu kaydet': 'Provision speichern',
  'Oran girilmedi': 'Kein Satz angegeben',
  'Oranı bilinmiyor olarak işaretle': 'Satz als unbekannt markieren',
  'Örn. 12,75': 'Z. B. 12,75',
  'Yeni komisyon (%)': 'Neue Provision (%)',
};

export default dict;
