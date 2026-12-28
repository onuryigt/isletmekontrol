// Panel dili: es sözlüğü, "satis-saati" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Bu saatlerin dışında ürün kasada satılamaz (ör. kahvaltı tabağı 07:00–11:00). Şubenin saati geçerlidir; 22:00–02:00 gibi gece yarısını aşan aralık da olur.': 'Fuera de este horario el producto no se puede vender en caja (p. ej., plato de desayuno 07:00–11:00). Se aplica la hora de la sucursal; también valen intervalos que pasan de medianoche, como 22:00–02:00.',
  'Satıldığı günler (seçilmezse her gün)': 'Días de venta (todos si no se elige ninguno)',
  'Satış başlangıcı': 'Inicio de venta',
  'Satış başlangıcını ve bitişini birlikte, birbirinden farklı yazın.': 'Indique el inicio y el fin de venta, y que sean distintos.',
  'Satış bitişi': 'Fin de venta',
  'Satış saatini ya da en az bir günü seçin.': 'Elija el horario de venta o al menos un día.',
  'Satış saatleri': 'Horario de venta',
  'Yalnız belirli saat ve günlerde sat': 'Vender solo en ciertos horarios y días',
};

export default dict;
