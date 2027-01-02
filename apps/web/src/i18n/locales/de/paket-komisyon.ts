// Panel dili: de sözlüğü, "paket-komisyon" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Bestellungen ohne Satz: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Geben Sie einen Satz von 0 bis 100 mit höchstens zwei Nachkommastellen ein.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Vergleichen Sie auch Einträge mit derselben Bestellnummer.',
  'Başlangıç tarihi': 'Startdatum',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Oran, bir sonraki değişikliğe kadar bu tarihten başlayarak satışlara uygulanır; önceki satışlar için daha eski bir tarih girin.': 'Leer lassen, um das heutige Datum der Filiale zu verwenden. Der Satz gilt ab diesem Datum bis zur nächsten Änderung; für frühere Verkäufe geben Sie ein früheres Datum ein.',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Leer lassen, um das heutige Datum der Filiale zu verwenden. Der neue Satz ergänzt fehlende Sätze bis zur nächsten Änderung. Gespeicherte Sätze bleiben erhalten.',
  'Bugünkü komisyon': 'Heutige Provision',
  'Kendi satış kanallarınız': 'Eigene Vertriebskanäle',
  'Kendi satış kanallarınızın komisyonu bu tabloda düşülmez; satış raporlarındaki Kanal payları raporunda görünür.': 'Die Provision Ihrer eigenen Vertriebskanäle wird in dieser Tabelle nicht abgezogen; Sie finden sie im Verkaufsbericht Kanalanteile.',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Bei provisionsfreien Bestellungen 0 eingeben. Bei unbekanntem Satz werden Nettoumsatz und Gewinn nicht berechnet.',
  'Komisyon geçmişi ve planlanan oranlar': 'Provisionsverlauf und geplante Sätze',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Provision gespeichert. Fehlende Sätze für {n} Bestellungen ergänzt.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Provisionssatz fehlt. Prüfen Sie die Einstellungen für den Zeitraum.',
  'Komisyonu kaydet': 'Provision speichern',
  'Oran girilmedi': 'Kein Satz angegeben',
  'Oranı bilinmiyor olarak işaretle': 'Satz als unbekannt markieren',
  'Örn. 12,75': 'Z. B. 12,75',
  'Satış ayarlarına eklediğiniz sipariş türleridir. Komisyon ödediğiniz kanalın oranını girin: Kanal payları raporunda kendi adıyla ayrılır ve komisyonu düşülür. Kanalı kullanan her şubede ayrı oran girin; biri eksikse o şubenin komisyon sonrası tutarı hesaplanmaz. Hiçbir şubede oranı olmayan tür raporda yerinde kalır.': 'Das sind die Bestellarten aus Ihren Verkaufseinstellungen. Geben Sie den Satz für einen Kanal ein, für den Sie Provision zahlen: Er erhält im Bericht der Kanalanteile eine eigene Zeile, die Provision wird abgezogen. Geben Sie in jeder Filiale, die den Kanal nutzt, einen Satz ein; fehlt er, wird der Betrag nach Provision dieser Filiale nicht berechnet. Arten ohne Satz in allen Filialen bleiben im Bericht, wo sie sind.',
  'Yeni komisyon (%)': 'Neue Provision (%)',
};

export default dict;
