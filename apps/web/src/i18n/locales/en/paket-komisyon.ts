// Panel dili: en sözlüğü, "paket-komisyon" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Orders missing a rate: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Enter a rate from 0 to 100 with up to two decimal places.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Also compare entries with the same order number.',
  'Başlangıç tarihi': 'Start date',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Oran, bir sonraki değişikliğe kadar bu tarihten başlayarak satışlara uygulanır; önceki satışlar için daha eski bir tarih girin.': 'Leave blank to use today\'s date at the branch. The rate applies to sales from this date until the next change; for earlier sales, enter an earlier date.',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Leave blank to use today\'s date at the branch. Until the next change, the new rate fills in missing order rates. Existing rates are preserved.',
  'Bugünkü komisyon': 'Today\'s commission',
  'Kendi satış kanallarınız': 'Your own sales channels',
  'Kendi satış kanallarınızın komisyonu bu tabloda düşülmez; satış raporlarındaki Kanal payları raporunda görünür.': 'Commission on your own sales channels is not deducted in this table; see the Channel shares report in sales reports.',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Enter 0 if there is no commission. Net sales and profit cannot be calculated if the rate is unknown.',
  'Komisyon geçmişi ve planlanan oranlar': 'Commission history and scheduled rates',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Commission saved. Missing rates filled in for {n} orders.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Commission rate missing. Check the period settings.',
  'Komisyonu kaydet': 'Save commission',
  'Oran girilmedi': 'Rate not set',
  'Oranı bilinmiyor olarak işaretle': 'Mark rate as unknown',
  'Örn. 12,75': 'E.g. 12.75',
  'Satış ayarlarına eklediğiniz sipariş türleridir. Komisyon ödediğiniz kanalın oranını girin: Kanal payları raporunda kendi adıyla ayrılır ve komisyonu düşülür. Kanalı kullanan her şubede ayrı oran girin; biri eksikse o şubenin komisyon sonrası tutarı hesaplanmaz. Hiçbir şubede oranı olmayan tür raporda yerinde kalır.': 'These are the order types you added in sales settings. Enter the rate for a channel you pay commission on: it gets its own row in the Channel shares report, with its commission deducted. Enter a rate at every branch that uses the channel; where one is missing, that branch\'s amount after commission is not calculated. Types with no rate at any branch stay where they are in the report.',
  'Yeni komisyon (%)': 'New commission (%)',
};

export default dict;
