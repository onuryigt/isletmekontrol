// Panel dili: es sözlüğü, "paket-komisyon" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Pedidos sin porcentaje: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Introduce un porcentaje de 0 a 100 con dos decimales como máximo.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Compara también los registros con el mismo número de pedido.',
  'Başlangıç tarihi': 'Fecha de inicio',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Oran, bir sonraki değişikliğe kadar bu tarihten başlayarak satışlara uygulanır; önceki satışlar için daha eski bir tarih girin.': 'Déjalo en blanco para usar la fecha de hoy en la sucursal. La tasa se aplica a las ventas desde esta fecha hasta el próximo cambio; para ventas anteriores, introduce una fecha anterior.',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Deja en blanco para usar la fecha de hoy de la sucursal. El nuevo porcentaje completa los pedidos sin porcentaje hasta el próximo cambio. Se conservan los porcentajes guardados.',
  'Bugünkü komisyon': 'Comisión de hoy',
  'Kendi satış kanallarınız': 'Tus propios canales de venta',
  'Kendi satış kanallarınızın komisyonu bu tabloda düşülmez; satış raporlarındaki Kanal payları raporunda görünür.': 'La comisión de tus propios canales no se descuenta en esta tabla; consúltala en el informe Cuotas por canal de los informes de venta.',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Introduce 0 si no hay comisión. Si se desconoce el porcentaje, no se calculan las ventas netas ni el beneficio.',
  'Komisyon geçmişi ve planlanan oranlar': 'Historial de comisiones y porcentajes programados',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Comisión guardada. Se completaron los porcentajes de {n} pedidos.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Falta el porcentaje de comisión. Revisa los ajustes del periodo.',
  'Komisyonu kaydet': 'Guardar comisión',
  'Oran girilmedi': 'Porcentaje sin definir',
  'Oranı bilinmiyor olarak işaretle': 'Marcar el porcentaje como desconocido',
  'Örn. 12,75': 'Ej. 12,75',
  'Satış ayarlarına eklediğiniz sipariş türleridir. Komisyon ödediğiniz kanalın oranını girin: Kanal payları raporunda kendi adıyla ayrılır ve komisyonu düşülür. Kanalı kullanan her şubede ayrı oran girin; biri eksikse o şubenin komisyon sonrası tutarı hesaplanmaz. Hiçbir şubede oranı olmayan tür raporda yerinde kalır.': 'Son los tipos de pedido que añadiste en los ajustes de venta. Introduce la tasa del canal por el que pagas comisión: tendrá su propia fila en el informe de cuotas por canal, con la comisión descontada. Introduce una tasa en cada sucursal que use el canal; si falta, no se calcula el importe tras la comisión de esa sucursal. Los tipos sin tasa en ninguna sucursal se quedan donde están.',
  'Yeni komisyon (%)': 'Nueva comisión (%)',
};

export default dict;
