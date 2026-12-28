// Panel dili: ru sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': 'Переименовать {ad}',
  '{ad} yazma izinleri': 'Права на запись: {ad}',
  '{n} çağrı, {hata} hata': 'Вызовов: {n}, ошибок: {hata}',
  '{n} işlem açık': 'Разрешено операций: {n}',
  'Açılan stok kartı arşive taşınır.': 'Созданная карточка товара перемещается в архив.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'Ассистент не может ничего удалить или окончательно провести.',
  'Bağlandı: {tarih}': 'Подключено: {tarih}',
  'Bağlantının adını değiştir': 'Переименовать подключение',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'Запросы подключённых ассистентов. Если даты не выбраны, за последние 30 дней.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'Этот запрос поступил от приложения на этом устройстве. Отклоните его, если вы не открывали приложение.',
  'Çağrı kaydı': 'Журнал вызовов',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'Выберите хотя бы одну группу. Ассистент читает только те данные, которые видите вы.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'Правило сопоставления перемещается в архив. Уже выставленные счета не меняются.',
  'Günlük çağrılar': 'Вызовы по дням',
  'Öneri ayrıntısı': 'Подробности предложения',
  'Panelde onayınızı bekler.': 'Ожидает вашего подтверждения в панели.',
  'Yalnız taslak yazar.': 'Создаёт только черновики.',
  'Yazabileceği işlemler (isteğe bağlı)': 'Разрешённые операции записи (необязательно)',
  'Yazmayı kapat': 'Отключить запись',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'Ваши права не позволяют разрешать операции записи.',
};

export default dict;
