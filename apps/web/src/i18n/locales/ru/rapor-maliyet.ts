// Panel dili: ru sözlüğü, "rapor-maliyet" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Заказы без ставки: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Введите ставку от 0 до 100 с точностью до двух знаков после запятой.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Сравните также записи с одинаковым номером заказа.',
  'Başlangıç tarihi': 'Дата начала',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Оставьте поле пустым для текущей даты филиала. До следующего изменения новая ставка заполнит пропуски в заказах. Сохранённые ставки не изменятся.',
  'Bugünkü komisyon': 'Комиссия на сегодня',
  'Eksik ürünleri incele ({gosterilen}/{toplam})': 'Товары с неполными данными ({gosterilen}/{toplam})',
  'Hesap dışı ciro {tutar}': 'Неучтённая выручка {tutar}',
  'Kâr hesabına yalnızca maliyeti bilinen satışlar girer.': 'При расчёте прибыли учтены только продажи с известной себестоимостью.',
  'KDV oranı yok': 'Не указана ставка НДС',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Если комиссии нет, введите 0. При неизвестной ставке чистая выручка и прибыль не рассчитываются.',
  'Komisyon geçmişi ve planlanan oranlar': 'История комиссий и запланированные ставки',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Комиссия сохранена. Заполнены пропущенные ставки в заказах: {n}.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Нет ставки комиссии. Проверьте настройки периода.',
  'Komisyonu kaydet': 'Сохранить комиссию',
  'Maliyet bilgisi bu raporda sunulmuyor.': 'В этом отчёте нет данных о себестоимости.',
  'Maliyet hesaplanamadı': 'Себестоимость не рассчитана',
  'Maliyet için stok modülü açık olmalıdır.': 'Чтобы видеть себестоимость, модуль склада должен быть включён.',
  'Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.': 'Столбцы себестоимости не показаны: нужно право видеть стоимость запасов во всех филиалах отчёта.',
  'Maliyet ve kâr': 'Себестоимость и прибыль',
  'Oran girilmedi': 'Ставка не указана',
  'Oranı bilinmiyor olarak işaretle': 'Отметить ставку как неизвестную',
  'Örn. 12,75': 'Например, 12,75',
  'Para birimi farklı': 'Другая валюта',
  'Rapordaki işletme reçete listesinde bulunamadı.': 'Предприятие из отчёта недоступно в списке рецептур.',
  'Reçetesi izlenmiyor': 'Учёт рецептуры отключён',
  'Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.': 'У филиалов разные валюты. Чтобы увидеть себестоимость и прибыль, выберите одно предприятие.',
  'Tahmini maliyet: her işletmenin kendi maliyet yöntemi ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Оценочная себестоимость: собственный метод каждого заведения и сегодняшний рецепт. Ингредиентов без средней цены: {yedek}. Позиций с известной себестоимостью {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama (şubenin kendi alışları) ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Оценочная себестоимость: средневзвешенная цена на день продажи (собственные закупки филиала) и сегодняшний рецепт. Ингредиентов без средней цены: {yedek}. Позиций с известной себестоимостью {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Оценочная себестоимость: средневзвешенная цена на день продажи и сегодняшний рецепт. Ингредиентов без средней цены: {yedek}. Позиций с известной себестоимостью {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı (şubenin kendi alışları) ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Оценочная себестоимость: последняя закупочная цена на день продажи (собственные закупки филиала) и сегодняшний рецепт. Позиций с известной себестоимостью {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Оценочная себестоимость: последняя закупочная цена на день продажи и сегодняшний рецепт. Позиции с известной себестоимостью {bilinen}/{toplam}.',
  'Ürün eşleşmemiş': 'Товар не сопоставлен',
  'Yeni komisyon (%)': 'Новая комиссия (%)',
};

export default dict;
