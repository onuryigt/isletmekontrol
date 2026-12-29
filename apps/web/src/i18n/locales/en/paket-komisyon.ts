// Panel dili: en sözlüğü, "paket-komisyon" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Orders missing a rate: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Enter a rate from 0 to 100 with up to two decimal places.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Also compare entries with the same order number.',
  'Başlangıç tarihi': 'Start date',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Leave blank to use today\'s date at the branch. Until the next change, the new rate fills in missing order rates. Existing rates are preserved.',
  'Bugünkü komisyon': 'Today\'s commission',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Enter 0 if there is no commission. Net sales and profit cannot be calculated if the rate is unknown.',
  'Komisyon geçmişi ve planlanan oranlar': 'Commission history and scheduled rates',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Commission saved. Missing rates filled in for {n} orders.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Commission rate missing. Check the period settings.',
  'Komisyonu kaydet': 'Save commission',
  'Oran girilmedi': 'Rate not set',
  'Oranı bilinmiyor olarak işaretle': 'Mark rate as unknown',
  'Örn. 12,75': 'E.g. 12.75',
  'Yeni komisyon (%)': 'New commission (%)',
};

export default dict;
