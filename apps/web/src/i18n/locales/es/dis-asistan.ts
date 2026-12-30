// Panel dili: es sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': 'Cambiar el nombre de {ad}',
  '{ad} yazma izinleri': 'Permisos de escritura de {ad}',
  '{n} çağrı, {hata} hata': '{n} llamadas, {hata} errores',
  '{n} işlem açık': '{n} operaciones activas',
  'Açılan stok kartı arşive taşınır.': 'El artículo de stock creado se mueve al archivo.',
  'Alınan ödemeyi taslak kaydeder; cari bakiye ve kasa değişmez.': 'Guarda un pago recibido como borrador; el saldo de la cuenta y la caja no cambian.',
  'Alış ya da satış faturasını taslak kaydeder; cari bakiye ve stok değişmez.': 'Guarda una factura de compra o venta como borrador; el saldo de la cuenta y el stock no cambian.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'El asistente no puede eliminar ni finalizar nada.',
  'Bağlandı: {tarih}': 'Conectado: {tarih}',
  'Bağlantının adını değiştir': 'Cambiar el nombre de la conexión',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'Solicitudes de los asistentes conectados. Últimos 30 días si no elige fechas.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'Esta solicitud viene de una aplicación de este dispositivo. Rechácela si no abrió la aplicación.',
  'Çağrı kaydı': 'Registro de llamadas',
  'Eksik stok kartını önerir; miktar ve maliyet yazmaz.': 'Propone un artículo de stock que falta; no escribe cantidad ni coste.',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'Elija al menos un grupo. El asistente solo lee los datos que usted puede ver.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'La regla de coincidencia se mueve al archivo. Las facturas ya emitidas no cambian.',
  'Faturadaki ürün adını stok kartına bağlayan kuralı önerir.': 'Propone una regla que vincula el nombre de un producto de la factura con un artículo de stock.',
  'Günlük çağrılar': 'Llamadas diarias',
  'Müşteri ya da tedarikçi kartında değişiklik önerir.': 'Propone un cambio en una ficha de cliente o proveedor.',
  'Öneri ayrıntısı': 'Detalle de la propuesta',
  'Panelde onayınızı bekler.': 'Espera su aprobación en el panel.',
  'Reçetesi olmayan ürün ya da yarı mamul için reçete önerir; var olan reçeteyi değiştirmez.': 'Propone una receta para un producto o semielaborado que no la tiene; no cambia las recetas existentes.',
  'Taslak vardiya planına vardiya ekler; personele duyurulmaz.': 'Añade un turno al plan en borrador; no se avisa al personal.',
  'Yalnız taslak yazar.': 'Solo escribe borradores.',
  'Yazabileceği işlemler (isteğe bağlı)': 'Operaciones que puede escribir (opcional)',
  'Yazmayı kapat': 'Desactivar escritura',
  'Yeni müşteri ya da tedarikçi kartı önerir.': 'Propone una nueva ficha de cliente o proveedor.',
  'Yeni stok kategorisi önerir; boş kaldıkça geri alınabilir.': 'Propone una nueva categoría de stock; se puede deshacer mientras esté vacía.',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'Sus permisos no le permiten conceder operaciones de escritura.',
};

export default dict;
