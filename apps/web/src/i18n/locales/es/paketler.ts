// Panel dili: es sözlüğü, "paketler" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Ek modüller': 'Módulos adicionales',
  'Hesabınız {tarih} tarihine kadar ücretsiz açık.': 'Su cuenta está abierta gratis hasta el {tarih}.',
  'Müşteriler QR menüyü açamaz, kiosktan ve telefondan sipariş verilemez. Menü görünümü, masa kodları ve raporlar silinmez.': 'Los clientes no pueden abrir el menú QR ni pedir desde el quiosco o el teléfono. La apariencia del menú, los códigos de mesa y los informes no se eliminan.',
  'QR menü ve kiosk': 'Menú QR y quiosco',
  'Rezervasyon': 'Reservas',
  'Satış ekranı, kasa, satış raporları, personel ve vardiya standart abonelikte. Ek modülleri işletmenize göre seçin.': 'La pantalla de venta, la caja, los informes de ventas, el personal y los turnos están en la suscripción estándar. Elija los módulos adicionales que necesite su negocio.',
  'Satış ekranı, masalar, ödeme ve kasa kapanır; bağlı terminaller satış yapamaz. Adisyonlar ve satış kayıtları silinmez; modülü yeniden açınca kaldığı yerden görünür.': 'La pantalla de venta, las mesas, el cobro y la caja se cierran; los terminales conectados no pueden vender. Las cuentas y las ventas no se eliminan; al reactivar el módulo continúa donde lo dejó.',
  'Standart abonelik': 'Suscripción estándar',
  'Standart abonelik, {branches} şube': 'Suscripción estándar, {branches} sucursales',
  'Standart abonelikte': 'En la suscripción estándar',
  'Standart abonelikte, ek ücret yok.': 'En la suscripción estándar, sin coste adicional.',
  'Şimdi abone olursanız ücretli dönem ücretsiz süre bitince başlar.': 'Si se suscribe ahora, el periodo de pago empieza al terminar el periodo gratuito.',
  'Ücretsiz süre': 'Periodo gratuito',
  'Yalnızca standart abonelik': 'Solo suscripción estándar',
  'Yemek platformları': 'Plataformas de comida',
  'Yemek platformlarından yeni sipariş alınmaz. Kendi paket servisiniz çalışmayı sürdürür; bağlantı ayarları ve eski siparişler silinmez.': 'No se reciben pedidos nuevos de las plataformas de comida. Su propio reparto sigue funcionando; los ajustes de conexión y los pedidos anteriores no se eliminan.',
  'Yeni rezervasyon açılamaz ve rezervasyon listesi görünmez. Kayıtlı rezervasyonlar silinmez.': 'No se pueden crear reservas y la lista de reservas no se muestra. Las reservas guardadas no se eliminan.',
  'yok, yalnızca standart abonelik': 'ninguno, solo suscripción estándar',
};

export default dict;
