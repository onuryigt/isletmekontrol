// Panel dili: en sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': 'Rename {ad}',
  '{ad} yazma izinleri': 'Write permissions for {ad}',
  '{n} çağrı, {hata} hata': '{n} calls, {hata} errors',
  '{n} işlem açık': '{n} actions on',
  'Açılan stok kartı arşive taşınır.': 'The stock item that was created is moved to the archive.',
  'Alınan ödemeyi taslak kaydeder; cari bakiye ve kasa değişmez.': 'Saves a received payment as a draft; account balance and cash register do not change.',
  'Alış ya da satış faturasını taslak kaydeder; cari bakiye ve stok değişmez.': 'Saves a purchase or sales invoice as a draft; account balance and stock do not change.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'The assistant cannot delete or finalize anything.',
  'Bağlandı: {tarih}': 'Connected: {tarih}',
  'Bağlantının adını değiştir': 'Rename connection',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'Requests from connected assistants. Last 30 days if you do not pick dates.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'This request comes from an app on this device. Decline it if you did not open the app.',
  'Çağrı kaydı': 'Call log',
  'Eksik stok kartını önerir; miktar ve maliyet yazmaz.': 'Suggests a missing stock item; does not write quantity or cost.',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'Choose at least one group. The assistant reads only the data you can see.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'The matching rule is moved to the archive. Invoices already issued do not change.',
  'Faturadaki ürün adını stok kartına bağlayan kuralı önerir.': 'Suggests a rule that links a product name on an invoice to a stock item.',
  'Günlük çağrılar': 'Daily calls',
  'Müşteri ya da tedarikçi kartında değişiklik önerir.': 'Suggests a change to a customer or supplier card.',
  'Öneri ayrıntısı': 'Suggestion details',
  'Panelde onayınızı bekler.': 'Waits for your approval in the panel.',
  'Reçetesi olmayan ürün ya da yarı mamul için reçete önerir; var olan reçeteyi değiştirmez.': 'Suggests a recipe for a product or semi-finished item that has none; it never changes an existing recipe.',
  'Taslak vardiya planına vardiya ekler; personele duyurulmaz.': 'Adds a shift to the draft schedule; staff are not notified.',
  'Yalnız taslak yazar.': 'Writes drafts only.',
  'Yazabileceği işlemler (isteğe bağlı)': 'Actions it can write (optional)',
  'Yazmayı kapat': 'Turn off writing',
  'Yeni müşteri ya da tedarikçi kartı önerir.': 'Suggests a new customer or supplier card.',
  'Yeni stok kategorisi önerir; boş kaldıkça geri alınabilir.': 'Suggests a new stock category; it can be undone while it is empty.',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'Your role does not let you grant any write actions.',
};

export default dict;
