// Panel dili: ru sözlüğü, "satis-saati" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Bu saatlerin dışında ürün kasada satılamaz (ör. kahvaltı tabağı 07:00–11:00). Şubenin saati geçerlidir; 22:00–02:00 gibi gece yarısını aşan aralık da olur.': 'Вне этого времени товар нельзя продать на кассе (например, завтрак 07:00–11:00). Действует время филиала; можно указать интервал через полночь, например 22:00–02:00.',
  'Bu tutar listede var.': 'Эта сумма уже есть в списке.',
  'Hazır yükleme tutarları': 'Готовые суммы пополнения',
  'Kasada müşteri hesabına QR ile bakiye yüklerken çıkan düğmeler. En çok 6 tutar; boşsa düğme çıkmaz.': 'Кнопки на кассе при пополнении счёта клиента по QR. Не более 6 сумм; если пусто, кнопок нет.',
  'Önceden seçili yükleme tutarı': 'Сумма пополнения, выбранная заранее',
  'Satıldığı günler (seçilmezse her gün)': 'Дни продажи (если не выбраны, каждый день)',
  'Satış başlangıcı': 'Начало продажи',
  'Satış başlangıcını ve bitişini birlikte, birbirinden farklı yazın.': 'Укажите и начало, и конец продажи; они должны различаться.',
  'Satış bitişi': 'Конец продажи',
  'Satış saatini ya da en az bir günü seçin.': 'Выберите время продажи или хотя бы один день.',
  'Satış saatleri': 'Время продажи',
  'Yalnız belirli saat ve günlerde sat': 'Продавать только в определённые часы и дни',
  'Yükleme kutusu bu tutarla açılır; kasiyer değiştirebilir.': 'Поле пополнения открывается с этой суммой; кассир может её изменить.',
  'Yükleme tutarı 0,01 ile 10.000.000 arasında olmalı.': 'Сумма пополнения должна быть от 0,01 до 10 000 000.',
};

export default dict;
