// Panel dili: ru sözlüğü, "pos-kurlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '-20 ile 20 arası': 'От -20 до 20',
  '{kod} kendiliğinden güncellensin': 'Обновлять {kod} автоматически',
  '{kod} payı (%)': 'Наценка {kod} (%)',
  '{tarih} bülteni, efektif alış kuru.': 'Бюллетень от {tarih}, курс покупки наличных.',
  '0,0001 ile 1000000 arasında, en fazla 6 ondalık basamak girin.': 'Введите число от 0,0001 до 1000000, не более 6 знаков после запятой.',
  'Başka döviz': 'Другие валюты',
  'Değişiklikleri incele': 'Проверить изменения',
  'Döviz kurları': 'Курсы валют',
  'Döviz kurları kaydedildi.': 'Курсы валют сохранены.',
  'Döviz listesi doğrulanamadı.': 'Не удалось проверить список валют.',
  'Dövizle ödeme kapanacak.': 'Оплата в иностранной валюте будет отключена.',
  'ekle': 'добавить',
  'Güncel kurları getir': 'Обновить курсы',
  'İşletme para birimi': 'Валюта предприятия',
  'kapat': 'отключить',
  'Kasada dövizle ödeme kapalı.': 'Оплата в иностранной валюте на кассе отключена.',
  'Kayıt doğrulanamadı. Güncel kurları kontrol edin.': 'Сохранение не подтверждено. Проверьте текущие курсы.',
  'Kayıtlı kur': 'Сохранённый курс',
  'Kendiliğinden güncellenen kur, yeni bülten çıkınca kasaya geçer. Pay eksi yazılırsa kasada kur o kadar düşük olur.': 'Автоматически обновляемый курс поступает на кассу с выходом нового бюллетеня. Отрицательная наценка настолько же снижает курс на кассе.',
  'Kendiliğinden güncellenir, pay {oran}': 'Обновляется автоматически, наценка {oran}',
  'Kendiliğinden güncellensin': 'Обновлять автоматически',
  'Kur %20’den fazla değişiyor. Ondalık ayracını kontrol edin.': 'Курс меняется более чем на 20 %. Проверьте десятичный разделитель.',
  'Kur okunuyor…': 'Чтение курсов…',
  'Kurlar başka bir ekranda değişti. Güncel listeyi açıp değişiklikleri yeniden kontrol edin.': 'Курсы изменились на другом экране. Обновите список и проверьте изменения.',
  'Kurları değiştirmek için işletme genelinde yetki gerekir.': 'Для изменения курсов нужны права на уровне всего предприятия.',
  'Kurları kaydet': 'Сохранить курсы',
  'Merkez Bankası bu dövizin kurunu yayınlamıyor; kuru elle yazın.': 'Центробанк не публикует курс этой валюты; введите его вручную.',
  'Merkez Bankası kuru {kur} olduğu hâlde kendiliğinden yazılmadı: fark %20’den büyük. Kuru getirip kontrol edin ve kaydedin.': 'Курс Центробанка — {kur}, но он не применён автоматически: разница больше 20 %. Загрузите курс, проверьте и сохраните.',
  'Merkez Bankası kurunu getir': 'Получить курсы Центробанка',
  'Payınız (%)': 'Ваша наценка (%)',
  'Sunucu güncellenene kadar kurlar yalnızca görüntülenebilir.': 'До обновления сервера курсы можно только просматривать.',
};

export default dict;
