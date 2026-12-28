// Panel dili: es sözlüğü, "satis-saati" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Bu saatlerin dışında ürün kasada satılamaz (ör. kahvaltı tabağı 07:00–11:00). Şubenin saati geçerlidir; 22:00–02:00 gibi gece yarısını aşan aralık da olur.': 'Fuera de este horario el producto no se puede vender en caja (p. ej., plato de desayuno 07:00–11:00). Se aplica la hora de la sucursal; también valen intervalos que pasan de medianoche, como 22:00–02:00.',
  'Bu tutar listede var.': 'Este importe ya está en la lista.',
  'Hazır yükleme tutarları': 'Importes de recarga predefinidos',
  'Kasada müşteri hesabına QR ile bakiye yüklerken çıkan düğmeler. En çok 6 tutar; boşsa düğme çıkmaz.': 'Botones que aparecen en caja al recargar la cuenta de un cliente por QR. Máximo 6 importes; si está vacío, no hay botones.',
  'Önceden seçili yükleme tutarı': 'Importe de recarga preseleccionado',
  'Satıldığı günler (seçilmezse her gün)': 'Días de venta (todos si no se elige ninguno)',
  'Satış başlangıcı': 'Inicio de venta',
  'Satış başlangıcını ve bitişini birlikte, birbirinden farklı yazın.': 'Indique el inicio y el fin de venta, y que sean distintos.',
  'Satış bitişi': 'Fin de venta',
  'Satış saatini ya da en az bir günü seçin.': 'Elija el horario de venta o al menos un día.',
  'Satış saatleri': 'Horario de venta',
  'Yalnız belirli saat ve günlerde sat': 'Vender solo en ciertos horarios y días',
  'Yükleme kutusu bu tutarla açılır; kasiyer değiştirebilir.': 'El cuadro de recarga se abre con este importe; el cajero puede cambiarlo.',
  'Yükleme tutarı 0,01 ile 10.000.000 arasında olmalı.': 'El importe de recarga debe estar entre 0,01 y 10.000.000.',
};

export default dict;
