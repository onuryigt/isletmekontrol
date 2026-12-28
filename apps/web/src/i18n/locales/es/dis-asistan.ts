// Panel dili: es sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': 'Cambiar el nombre de {ad}',
  '{ad} yazma izinleri': 'Permisos de escritura de {ad}',
  '{n} çağrı, {hata} hata': '{n} llamadas, {hata} errores',
  '{n} işlem açık': '{n} operaciones activas',
  'Açılan stok kartı arşive taşınır.': 'El artículo de stock creado se mueve al archivo.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'El asistente no puede eliminar ni finalizar nada.',
  'Bağlandı: {tarih}': 'Conectado: {tarih}',
  'Bağlantının adını değiştir': 'Cambiar el nombre de la conexión',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'Solicitudes de los asistentes conectados. Últimos 30 días si no elige fechas.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'Esta solicitud viene de una aplicación de este dispositivo. Rechácela si no abrió la aplicación.',
  'Çağrı kaydı': 'Registro de llamadas',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'Elija al menos un grupo. El asistente solo lee los datos que usted puede ver.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'La regla de coincidencia se mueve al archivo. Las facturas ya emitidas no cambian.',
  'Günlük çağrılar': 'Llamadas diarias',
  'Öneri ayrıntısı': 'Detalle de la propuesta',
  'Panelde onayınızı bekler.': 'Espera su aprobación en el panel.',
  'Yalnız taslak yazar.': 'Solo escribe borradores.',
  'Yazabileceği işlemler (isteğe bağlı)': 'Operaciones que puede escribir (opcional)',
  'Yazmayı kapat': 'Desactivar escritura',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'Sus permisos no le permiten conceder operaciones de escritura.',
};

export default dict;
