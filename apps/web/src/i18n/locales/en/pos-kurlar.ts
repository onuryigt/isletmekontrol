// Panel dili: en sözlüğü, "pos-kurlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '-20 ile 20 arası': 'Between -20 and 20',
  '{kod} kendiliğinden güncellensin': 'Update {kod} automatically',
  '{kod} payı (%)': '{kod} margin (%)',
  '{tarih} bülteni, efektif alış kuru.': '{tarih} bulletin, banknote buying rate.',
  '0,0001 ile 1000000 arasında, en fazla 6 ondalık basamak girin.': 'Enter a value between 0.0001 and 1000000 with up to 6 decimal places.',
  'Başka döviz': 'Other currencies',
  'Değişiklikleri incele': 'Review changes',
  'Döviz kurları': 'Exchange rates',
  'Döviz kurları kaydedildi.': 'Exchange rates saved.',
  'Döviz listesi doğrulanamadı.': 'Could not verify the currency list.',
  'Dövizle ödeme kapanacak.': 'Foreign currency payments will be disabled.',
  'ekle': 'add',
  'Güncel kurları getir': 'Reload exchange rates',
  'İşletme para birimi': 'Business currency',
  'kapat': 'disable',
  'Kasada dövizle ödeme kapalı.': 'Foreign currency payments are disabled at the register.',
  'Kayıt doğrulanamadı. Güncel kurları kontrol edin.': 'Could not confirm the save. Check the current rates.',
  'Kayıtlı kur': 'Saved rate',
  'Kendiliğinden güncellenen kur, yeni bülten çıkınca kasaya geçer. Pay eksi yazılırsa kasada kur o kadar düşük olur.': 'An automatically updated rate reaches the till when a new bulletin is published. A negative margin lowers the till rate by that much.',
  'Kendiliğinden güncellenir, pay {oran}': 'Updates automatically, margin {oran}',
  'Kendiliğinden güncellensin': 'Update automatically',
  'Kur %20’den fazla değişiyor. Ondalık ayracını kontrol edin.': 'The rate is changing by more than 20%. Check the decimal point.',
  'Kur okunuyor…': 'Reading rates…',
  'Kurlar başka bir ekranda değişti. Güncel listeyi açıp değişiklikleri yeniden kontrol edin.': 'Rates changed on another screen. Reload the list and review your changes.',
  'Kurları değiştirmek için işletme genelinde yetki gerekir.': 'You need business-wide permission to change exchange rates.',
  'Kurları kaydet': 'Save rates',
  'Merkez Bankası bu dövizin kurunu yayınlamıyor; kuru elle yazın.': 'The central bank does not publish a rate for this currency; enter it by hand.',
  'Merkez Bankası kuru {kur} olduğu hâlde kendiliğinden yazılmadı: fark %20’den büyük. Kuru getirip kontrol edin ve kaydedin.': 'The Central Bank rate is {kur} but was not applied automatically: the difference is over 20%. Fetch the rate, check it and save.',
  'Merkez Bankası kurunu getir': 'Get central bank rates',
  'Payınız (%)': 'Your margin (%)',
  'Sunucu güncellenene kadar kurlar yalnızca görüntülenebilir.': 'Rates are read-only until the server is updated.',
};

export default dict;
