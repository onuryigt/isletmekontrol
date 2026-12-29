// Panel dili: en sözlüğü, "paketler" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Ek modüller': 'Add-on modules',
  'Hesabınız {tarih} tarihine kadar ücretsiz açık.': 'Your account is open free of charge until {tarih}.',
  'Müşteriler QR menüyü açamaz, kiosktan ve telefondan sipariş verilemez. Menü görünümü, masa kodları ve raporlar silinmez.': 'Customers cannot open the QR menu, and orders cannot be placed from the kiosk or a phone. Menu appearance, table codes and reports are not deleted.',
  'QR menü ve kiosk': 'QR menu and kiosk',
  'Rezervasyon': 'Reservations',
  'Satış ekranı, kasa, satış raporları, personel ve vardiya standart abonelikte. Ek modülleri işletmenize göre seçin.': 'The sales screen, till, sales reports, staff and shifts are in the standard subscription. Choose the add-on modules that suit your business.',
  'Satış ekranı, masalar, ödeme ve kasa kapanır; bağlı terminaller satış yapamaz. Adisyonlar ve satış kayıtları silinmez; modülü yeniden açınca kaldığı yerden görünür.': 'The sales screen, tables, payment and till are closed; connected terminals cannot sell. Checks and sales records are not deleted; turn the module back on to continue where you left off.',
  'Standart abonelik': 'Standard subscription',
  'Standart abonelik, {branches} şube': 'Standard subscription, {branches} branches',
  'Standart abonelikte': 'In the standard subscription',
  'Standart abonelikte, ek ücret yok.': 'In the standard subscription, no extra charge.',
  'Şimdi abone olursanız ücretli dönem ücretsiz süre bitince başlar.': 'If you subscribe now, the paid period starts when the free period ends.',
  'Ücretsiz süre': 'Free period',
  'Yalnızca standart abonelik': 'Standard subscription only',
  'Yemek platformları': 'Food delivery platforms',
  'Yemek platformlarından yeni sipariş alınmaz. Kendi paket servisiniz çalışmayı sürdürür; bağlantı ayarları ve eski siparişler silinmez.': 'No new orders are received from food delivery platforms. Your own delivery service keeps working; connection settings and past orders are not deleted.',
  'Yeni rezervasyon açılamaz ve rezervasyon listesi görünmez. Kayıtlı rezervasyonlar silinmez.': 'New reservations cannot be created and the reservation list is hidden. Saved reservations are not deleted.',
  'yok, yalnızca standart abonelik': 'none, standard subscription only',
};

export default dict;
