// Panel dili: ru sözlüğü, "paket-komisyon" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Заказы без ставки: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Введите ставку от 0 до 100 с точностью до двух знаков после запятой.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Сравните также записи с одинаковым номером заказа.',
  'Başlangıç tarihi': 'Дата начала',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Oran, bir sonraki değişikliğe kadar bu tarihten başlayarak satışlara uygulanır; önceki satışlar için daha eski bir tarih girin.': 'Оставьте пустым, чтобы использовать сегодняшнюю дату филиала. Ставка действует для продаж с этой даты до следующего изменения; для более ранних продаж укажите более раннюю дату.',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Оставьте поле пустым для текущей даты филиала. До следующего изменения новая ставка заполнит пропуски в заказах. Сохранённые ставки не изменятся.',
  'Bugünkü komisyon': 'Комиссия на сегодня',
  'Kendi satış kanallarınız': 'Ваши собственные каналы продаж',
  'Kendi satış kanallarınızın komisyonu bu tabloda düşülmez; satış raporlarındaki Kanal payları raporunda görünür.': 'Комиссия ваших собственных каналов в этой таблице не вычитается; смотрите отчёт «Доли каналов» в отчётах о продажах.',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Если комиссии нет, введите 0. При неизвестной ставке чистая выручка и прибыль не рассчитываются.',
  'Komisyon geçmişi ve planlanan oranlar': 'История комиссий и запланированные ставки',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Комиссия сохранена. Заполнены пропущенные ставки в заказах: {n}.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Нет ставки комиссии. Проверьте настройки периода.',
  'Komisyonu kaydet': 'Сохранить комиссию',
  'Oran girilmedi': 'Ставка не указана',
  'Oranı bilinmiyor olarak işaretle': 'Отметить ставку как неизвестную',
  'Örn. 12,75': 'Например, 12,75',
  'Satış ayarlarına eklediğiniz sipariş türleridir. Komisyon ödediğiniz kanalın oranını girin: Kanal payları raporunda kendi adıyla ayrılır ve komisyonu düşülür. Kanalı kullanan her şubede ayrı oran girin; biri eksikse o şubenin komisyon sonrası tutarı hesaplanmaz. Hiçbir şubede oranı olmayan tür raporda yerinde kalır.': 'Это типы заказов из настроек продаж. Укажите ставку для канала, за который платите комиссию: в отчёте о долях каналов он получит отдельную строку с вычетом комиссии. Укажите ставку в каждом филиале, где используется канал; если её нет, сумма после комиссии для этого филиала не рассчитывается. Типы без ставки во всех филиалах останутся на своём месте.',
  'Yeni komisyon (%)': 'Новая комиссия (%)',
};

export default dict;
