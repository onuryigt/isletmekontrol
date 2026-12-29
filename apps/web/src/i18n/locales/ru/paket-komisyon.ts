// Panel dili: ru sözlüğü, "paket-komisyon" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Заказы без ставки: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Введите ставку от 0 до 100 с точностью до двух знаков после запятой.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Сравните также записи с одинаковым номером заказа.',
  'Başlangıç tarihi': 'Дата начала',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Оставьте поле пустым для текущей даты филиала. До следующего изменения новая ставка заполнит пропуски в заказах. Сохранённые ставки не изменятся.',
  'Bugünkü komisyon': 'Комиссия на сегодня',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Если комиссии нет, введите 0. При неизвестной ставке чистая выручка и прибыль не рассчитываются.',
  'Komisyon geçmişi ve planlanan oranlar': 'История комиссий и запланированные ставки',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Комиссия сохранена. Заполнены пропущенные ставки в заказах: {n}.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Нет ставки комиссии. Проверьте настройки периода.',
  'Komisyonu kaydet': 'Сохранить комиссию',
  'Oran girilmedi': 'Ставка не указана',
  'Oranı bilinmiyor olarak işaretle': 'Отметить ставку как неизвестную',
  'Örn. 12,75': 'Например, 12,75',
  'Yeni komisyon (%)': 'Новая комиссия (%)',
};

export default dict;
