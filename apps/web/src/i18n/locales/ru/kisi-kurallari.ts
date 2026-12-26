import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Satış ekranı PIN\'i kaldırılan kişi sayısı: {n}. Bu kişiler yeni PIN\'lerini Hesabım sayfasından kendileri belirlemeli.': 'Сотрудников, у которых удалён PIN для экрана продаж: {n}. Им нужно самостоятельно задать новый PIN на странице «Мой аккаунт».',
  '{kisi} adlı kişinin satış ekranı PIN\'i kaldırıldı. Yeni PIN\'ini Hesabım sayfasından kendisi belirlemeli.': 'PIN для экрана продаж удалён. Сотрудник: {kisi}. Новый PIN он должен задать самостоятельно на странице «Мой аккаунт».',
  'Satış ekranı PIN\'iniz kaldırıldı. Satış ekranına girmek için Hesabım sayfasından yeni PIN\'inizi belirleyin.': 'Ваш PIN для экрана продаж удалён. Чтобы работать на экране продаж, задайте новый PIN на странице «Мой аккаунт».',
  'Bu roldeki kişi satış ekranı PIN\'ini kendisi belirler (Hesabım sayfasından).': 'Сотрудник с этой ролью сам задаёт PIN для экрана продаж (на странице «Мой аккаунт»).',
  'Ekibe katıldınız': 'Вы присоединились к команде',
  'Durumu düzenle': 'Изменить статус',
  'Başka bir şubede de açık adisyonu var.': 'В другом филиале тоже есть открытые счета.',
  'Açık kurye vardiyası': 'Открытая курьерская смена',
  'Üzerinde nakit var': 'Есть наличные на руках',
  'Paket: {n}': 'Доставки: {n}',
  'Kuryede nakit ya da paket varsa önce satış ekranında paketleri sonuçlandırın, nakdi teslim alıp vardiyayı kapatın.': 'Если у курьера есть наличные или доставки, сначала завершите доставки на экране продаж, примите наличные и закройте смену.',
  'Açık işler kontrol edilemedi. Pasife almadan önce kasayı ve mesaiyi kontrol edin.': 'Не удалось проверить незавершённые операции. Проверьте кассу и рабочее время перед деактивацией.',
  'Pasife almadan önce kasaları sayın ve çevrimdışı işlemleri eşitleyin.': 'Перед деактивацией пересчитайте кассы и синхронизируйте офлайн-операции.',
  'Satış ekranı PIN\'i durur; kişi yeniden etkinleşince geçerli olur.': 'PIN для экрана продаж сохраняется и снова заработает после повторной активации сотрудника.',
};

export default dict;
