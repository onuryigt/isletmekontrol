// Panel dili: de sözlüğü, "paketler" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Ek modüller': 'Zusatzmodule',
  'Hesabınız {tarih} tarihine kadar ücretsiz açık.': 'Ihr Konto ist bis zum {tarih} kostenlos freigeschaltet.',
  'Müşteriler QR menüyü açamaz, kiosktan ve telefondan sipariş verilemez. Menü görünümü, masa kodları ve raporlar silinmez.': 'Gäste können das QR-Menü nicht öffnen, und Bestellungen über Kiosk und Telefon sind nicht möglich. Menüdarstellung, Tischcodes und Berichte werden nicht gelöscht.',
  'QR menü ve kiosk': 'QR-Menü und Kiosk',
  'Rezervasyon': 'Reservierung',
  'Satış ekranı, kasa, satış raporları, personel ve vardiya standart abonelikte. Ek modülleri işletmenize göre seçin.': 'Verkaufsbildschirm, Kasse, Verkaufsberichte, Personal und Schichten sind im Standardabo enthalten. Wählen Sie die Zusatzmodule passend zu Ihrem Betrieb.',
  'Satış ekranı, masalar, ödeme ve kasa kapanır; bağlı terminaller satış yapamaz. Adisyonlar ve satış kayıtları silinmez; modülü yeniden açınca kaldığı yerden görünür.': 'Verkaufsbildschirm, Tische, Zahlung und Kasse werden geschlossen; verbundene Terminals können nicht verkaufen. Rechnungen und Verkaufsdaten werden nicht gelöscht; nach dem Einschalten geht es dort weiter, wo Sie aufgehört haben.',
  'Standart abonelik': 'Standardabo',
  'Standart abonelik, {branches} şube': 'Standardabo, {branches} Filialen',
  'Standart abonelikte': 'Im Standardabo enthalten',
  'Standart abonelikte, ek ücret yok.': 'Im Standardabo enthalten, ohne Aufpreis.',
  'Şimdi abone olursanız ücretli dönem ücretsiz süre bitince başlar.': 'Wenn Sie jetzt abonnieren, beginnt der bezahlte Zeitraum nach dem kostenlosen Zeitraum.',
  'Ücretsiz süre': 'Kostenloser Zeitraum',
  'Yalnızca standart abonelik': 'Nur Standardabo',
  'Yemek platformları': 'Lieferplattformen',
  'Yemek platformlarından yeni sipariş alınmaz. Kendi paket servisiniz çalışmayı sürdürür; bağlantı ayarları ve eski siparişler silinmez.': 'Von Lieferplattformen werden keine neuen Bestellungen angenommen. Ihr eigener Lieferdienst läuft weiter; Verbindungseinstellungen und alte Bestellungen werden nicht gelöscht.',
  'Yeni rezervasyon açılamaz ve rezervasyon listesi görünmez. Kayıtlı rezervasyonlar silinmez.': 'Neue Reservierungen können nicht angelegt werden und die Reservierungsliste ist ausgeblendet. Gespeicherte Reservierungen werden nicht gelöscht.',
  'yok, yalnızca standart abonelik': 'keine, nur Standardabo',
};

export default dict;
