// Panel dili: en sözlüğü, "rapor-maliyet" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Orders missing a rate: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Enter a rate from 0 to 100 with up to two decimal places.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Also compare entries with the same order number.',
  'Başlangıç tarihi': 'Start date',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Leave blank to use today\'s date at the branch. Until the next change, the new rate fills in missing order rates. Existing rates are preserved.',
  'Bugünkü komisyon': 'Today\'s commission',
  'Eksik ürünleri incele ({gosterilen}/{toplam})': 'Review products with missing data ({gosterilen}/{toplam})',
  'Hesap dışı ciro {tutar}': 'Excluded revenue {tutar}',
  'Kâr hesabına yalnızca maliyeti bilinen satışlar girer.': 'Profit includes only sales with a known cost.',
  'KDV oranı yok': 'VAT rate missing',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Enter 0 if there is no commission. Net sales and profit cannot be calculated if the rate is unknown.',
  'Komisyon geçmişi ve planlanan oranlar': 'Commission history and scheduled rates',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Commission saved. Missing rates filled in for {n} orders.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Commission rate missing. Check the period settings.',
  'Komisyonu kaydet': 'Save commission',
  'Maliyet bilgisi bu raporda sunulmuyor.': 'This report does not include costs.',
  'Maliyet hesaplanamadı': 'Cost unavailable',
  'Maliyet için stok modülü açık olmalıdır.': 'The stock module must be on to see cost.',
  'Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.': 'Cost columns are not shown: you need permission to view stock value in every branch of the report.',
  'Maliyet ve kâr': 'Cost and profit',
  'Oran girilmedi': 'Rate not set',
  'Oranı bilinmiyor olarak işaretle': 'Mark rate as unknown',
  'Örn. 12,75': 'E.g. 12.75',
  'Para birimi farklı': 'Different currency',
  'Rapordaki işletme reçete listesinde bulunamadı.': 'The business in this report is unavailable in your recipe list.',
  'Reçetesi izlenmiyor': 'Recipe tracking is off',
  'Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.': 'The branches use different currencies. Select a single business to see cost and profit.',
  'Tahmini maliyet: her işletmenin kendi maliyet yöntemi ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Estimated cost: each business\'s own cost method and today\'s recipe. Ingredients without an average: {yedek}. Items with known cost {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama (şubenin kendi alışları) ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Estimated cost: weighted average on the day of sale (the branch\'s own purchases) and today\'s recipe. Ingredients without an average: {yedek}. Items with known cost {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Estimated cost: weighted average on the day of sale and today\'s recipe. Ingredients without an average: {yedek}. Items with known cost {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı (şubenin kendi alışları) ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Estimated cost: last purchase price on the day of sale (the branch\'s own purchases) and today\'s recipe. Items with known cost {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Estimated cost: last purchase price on the day of sale and today\'s recipe. Items with known cost {bilinen}/{toplam}.',
  'Ürün eşleşmemiş': 'Product not matched',
  'Yeni komisyon (%)': 'New commission (%)',
};

export default dict;
