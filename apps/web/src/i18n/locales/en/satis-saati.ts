// Panel dili: en sözlüğü, "satis-saati" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Bu saatlerin dışında ürün kasada satılamaz (ör. kahvaltı tabağı 07:00–11:00). Şubenin saati geçerlidir; 22:00–02:00 gibi gece yarısını aşan aralık da olur.': 'Outside these hours the item cannot be sold at the till (e.g. breakfast plate 07:00–11:00). Branch time applies; ranges past midnight such as 22:00–02:00 also work.',
  'Bu tutar listede var.': 'This amount is already in the list.',
  'Hazır yükleme tutarları': 'Preset top-up amounts',
  'Kasada müşteri hesabına QR ile bakiye yüklerken çıkan düğmeler. En çok 6 tutar; boşsa düğme çıkmaz.': 'Buttons shown at the till when topping up a customer account by QR. Up to 6 amounts; no buttons if empty.',
  'Önceden seçili yükleme tutarı': 'Preselected top-up amount',
  'Satıldığı günler (seçilmezse her gün)': 'Days sold (every day if none selected)',
  'Satış başlangıcı': 'Sale start',
  'Satış başlangıcını ve bitişini birlikte, birbirinden farklı yazın.': 'Enter both the sale start and end, and make them different.',
  'Satış bitişi': 'Sale end',
  'Satış saatini ya da en az bir günü seçin.': 'Choose the sale hours or at least one day.',
  'Satış saatleri': 'Sale hours',
  'Yalnız belirli saat ve günlerde sat': 'Sell only at certain hours and days',
  'Yükleme kutusu bu tutarla açılır; kasiyer değiştirebilir.': 'The top-up box opens with this amount; the cashier can change it.',
  'Yükleme tutarı 0,01 ile 10.000.000 arasında olmalı.': 'The top-up amount must be between 0.01 and 10,000,000.',
};

export default dict;
