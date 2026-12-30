// Panel dili: es sözlüğü, "kurulum-ilk-adimlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{gün} kapalı': '{gün} cerrado',
  '{zaman} itibarıyla satışlarınız raporlarınıza işleniyor. Hayırlı olsun!': 'Desde el {zaman}, sus ventas se reflejan en sus informes. ¡Enhorabuena!',
  'Bu bağlantının süresi dolmuş ya da bağlantı daha önce kullanılmış. Yeni bir bağlantı isteyin.': 'Este enlace ha caducado o ya se ha utilizado. Solicite uno nuevo.',
  'Bu saatler öneridir. Kontrol edip kaydedin.': 'Este horario es una sugerencia. Revíselo y guárdelo.',
  'Henüz masa eklenmedi. Masalı satış için bölüm ve masaları ekleyin; masasız çalışıyorsanız masalı satışı kapatın.': 'Aún no hay mesas. Añada zonas y mesas para el servicio de mesa o desactívelo si trabaja sin mesas.',
  'Hiç çıktı vermemiş yazıcı: {n}. Satıştan önce deneme çıktısı alın.': 'Impresoras que nunca han impreso: {n}. Haga una impresión de prueba antes de vender.',
  'İlk satışınız kaydedildi': 'Su primera venta está registrada',
  'İşletmenizin kurulumu sürüyor. Bazı bilgiler ve ekranlar henüz hazır olmayabilir.': 'Su negocio aún se está configurando. Es posible que algunos datos y pantallas todavía no estén listos.',
  'Kutlamayı kapat': 'Cerrar la felicitación',
  'Masasız çalışıyorum': 'Trabajo sin mesas',
  'Pazartesi saatini her güne uygula': 'Aplicar el horario del lunes a todos los días',
  'Satışları gör': 'Ver ventas',
  'Yazıcıyı dene': 'Probar la impresora',
};

export default dict;
