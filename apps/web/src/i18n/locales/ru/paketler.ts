// Panel dili: ru sözlüğü, "paketler" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Ek modüller': 'Дополнительные модули',
  'Hesabınız {tarih} tarihine kadar ücretsiz açık.': 'Ваш аккаунт открыт бесплатно до {tarih}.',
  'Müşteriler QR menüyü açamaz, kiosktan ve telefondan sipariş verilemez. Menü görünümü, masa kodları ve raporlar silinmez.': 'Гости не могут открыть QR-меню, заказы с киоска и телефона недоступны. Вид меню, коды столов и отчёты не удаляются.',
  'QR menü ve kiosk': 'QR-меню и киоск',
  'Rezervasyon': 'Бронирование',
  'Satış ekranı, kasa, satış raporları, personel ve vardiya standart abonelikte. Ek modülleri işletmenize göre seçin.': 'Экран продаж, касса, отчёты о продажах, персонал и смены входят в стандартную подписку. Выберите дополнительные модули для своего заведения.',
  'Satış ekranı, masalar, ödeme ve kasa kapanır; bağlı terminaller satış yapamaz. Adisyonlar ve satış kayıtları silinmez; modülü yeniden açınca kaldığı yerden görünür.': 'Экран продаж, столы, оплата и касса закрываются; подключённые терминалы не могут продавать. Счета и записи о продажах не удаляются; после включения модуля вы продолжите с того же места.',
  'Standart abonelik': 'Стандартная подписка',
  'Standart abonelik, {branches} şube': 'Стандартная подписка, филиалов: {branches}',
  'Standart abonelikte': 'В стандартной подписке',
  'Standart abonelikte, ek ücret yok.': 'В стандартной подписке, без доплаты.',
  'Şimdi abone olursanız ücretli dönem ücretsiz süre bitince başlar.': 'Если оформить подписку сейчас, оплаченный период начнётся после окончания бесплатного.',
  'Ücretsiz süre': 'Бесплатный период',
  'Yalnızca standart abonelik': 'Только стандартная подписка',
  'Yemek platformları': 'Платформы доставки еды',
  'Yemek platformlarından yeni sipariş alınmaz. Kendi paket servisiniz çalışmayı sürdürür; bağlantı ayarları ve eski siparişler silinmez.': 'Новые заказы с платформ доставки еды не принимаются. Ваша собственная доставка продолжает работать; настройки подключения и прежние заказы не удаляются.',
  'Yeni rezervasyon açılamaz ve rezervasyon listesi görünmez. Kayıtlı rezervasyonlar silinmez.': 'Новые брони создать нельзя, список броней скрыт. Сохранённые брони не удаляются.',
  'yok, yalnızca standart abonelik': 'нет, только стандартная подписка',
};

export default dict;
