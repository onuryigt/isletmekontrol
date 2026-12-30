// Panel dili: ru sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': 'Переименовать {ad}',
  '{ad} yazma izinleri': 'Права на запись: {ad}',
  '{n} çağrı, {hata} hata': 'Вызовов: {n}, ошибок: {hata}',
  '{n} işlem açık': 'Разрешено операций: {n}',
  'Açılan stok kartı arşive taşınır.': 'Созданная карточка товара перемещается в архив.',
  'Alınan ödemeyi taslak kaydeder; cari bakiye ve kasa değişmez.': 'Сохраняет полученную оплату как черновик; баланс контрагента и касса не меняются.',
  'Alış ya da satış faturasını taslak kaydeder; cari bakiye ve stok değişmez.': 'Сохраняет счёт на покупку или продажу как черновик; баланс контрагента и остатки не меняются.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'Ассистент не может ничего удалить или окончательно провести.',
  'Bağlandı: {tarih}': 'Подключено: {tarih}',
  'Bağlantının adını değiştir': 'Переименовать подключение',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'Запросы подключённых ассистентов. Если даты не выбраны, за последние 30 дней.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'Этот запрос поступил от приложения на этом устройстве. Отклоните его, если вы не открывали приложение.',
  'Çağrı kaydı': 'Журнал вызовов',
  'Eksik stok kartını önerir; miktar ve maliyet yazmaz.': 'Предлагает недостающую карточку товара; количество и себестоимость не записывает.',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'Выберите хотя бы одну группу. Ассистент читает только те данные, которые видите вы.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'Правило сопоставления перемещается в архив. Уже выставленные счета не меняются.',
  'Faturadaki ürün adını stok kartına bağlayan kuralı önerir.': 'Предлагает правило, связывающее название товара в счёте с карточкой товара.',
  'Günlük çağrılar': 'Вызовы по дням',
  'Müşteri ya da tedarikçi kartında değişiklik önerir.': 'Предлагает изменение в карточке клиента или поставщика.',
  'Öneri ayrıntısı': 'Подробности предложения',
  'Panelde onayınızı bekler.': 'Ожидает вашего подтверждения в панели.',
  'Reçetesi olmayan ürün ya da yarı mamul için reçete önerir; var olan reçeteyi değiştirmez.': 'Предлагает рецепт для товара или полуфабриката без рецепта; существующий рецепт не меняет.',
  'Taslak vardiya planına vardiya ekler; personele duyurulmaz.': 'Добавляет смену в черновик графика; персонал не уведомляется.',
  'Yalnız taslak yazar.': 'Создаёт только черновики.',
  'Yazabileceği işlemler (isteğe bağlı)': 'Разрешённые операции записи (необязательно)',
  'Yazmayı kapat': 'Отключить запись',
  'Yeni müşteri ya da tedarikçi kartı önerir.': 'Предлагает новую карточку клиента или поставщика.',
  'Yeni stok kategorisi önerir; boş kaldıkça geri alınabilir.': 'Предлагает новую категорию склада; пока она пуста, её можно отменить.',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'Ваши права не позволяют разрешать операции записи.',
};

export default dict;
