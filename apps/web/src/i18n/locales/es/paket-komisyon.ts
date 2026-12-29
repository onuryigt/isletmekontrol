// Panel dili: es sözlüğü, "paket-komisyon" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Pedidos sin porcentaje: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Introduce un porcentaje de 0 a 100 con dos decimales como máximo.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Compara también los registros con el mismo número de pedido.',
  'Başlangıç tarihi': 'Fecha de inicio',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Deja en blanco para usar la fecha de hoy de la sucursal. El nuevo porcentaje completa los pedidos sin porcentaje hasta el próximo cambio. Se conservan los porcentajes guardados.',
  'Bugünkü komisyon': 'Comisión de hoy',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Introduce 0 si no hay comisión. Si se desconoce el porcentaje, no se calculan las ventas netas ni el beneficio.',
  'Komisyon geçmişi ve planlanan oranlar': 'Historial de comisiones y porcentajes programados',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Comisión guardada. Se completaron los porcentajes de {n} pedidos.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Falta el porcentaje de comisión. Revisa los ajustes del periodo.',
  'Komisyonu kaydet': 'Guardar comisión',
  'Oran girilmedi': 'Porcentaje sin definir',
  'Oranı bilinmiyor olarak işaretle': 'Marcar el porcentaje como desconocido',
  'Örn. 12,75': 'Ej. 12,75',
  'Yeni komisyon (%)': 'Nueva comisión (%)',
};

export default dict;
