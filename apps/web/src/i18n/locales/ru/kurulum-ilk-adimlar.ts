// Panel dili: ru sözlüğü, "kurulum-ilk-adimlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{gün} kapalı': '{gün}: закрыто',
  '{zaman} itibarıyla satışlarınız raporlarınıza işleniyor. Hayırlı olsun!': 'С {zaman} ваши продажи попадают в отчёты. Поздравляем!',
  'Bu bağlantının süresi dolmuş ya da bağlantı daha önce kullanılmış. Yeni bir bağlantı isteyin.': 'Срок действия ссылки истёк или она уже использована. Запросите новую ссылку.',
  'Bu saatler öneridir. Kontrol edip kaydedin.': 'Это предложенные часы. Проверьте и сохраните.',
  'Henüz masa eklenmedi. Masalı satış için bölüm ve masaları ekleyin; masasız çalışıyorsanız masalı satışı kapatın.': 'Столы ещё не добавлены. Добавьте залы и столы для обслуживания за столами или отключите его, если работаете без столов.',
  'Hiç çıktı vermemiş yazıcı: {n}. Satıştan önce deneme çıktısı alın.': 'Принтеры, которые ещё ни разу не печатали: {n}. Сделайте пробную печать до начала продаж.',
  'İlk satışınız kaydedildi': 'Ваша первая продажа записана',
  'İşletmenizin kurulumu sürüyor. Bazı bilgiler ve ekranlar henüz hazır olmayabilir.': 'Настройка вашего заведения ещё продолжается. Некоторые данные и экраны могут быть ещё не готовы.',
  'Kutlamayı kapat': 'Закрыть поздравление',
  'Masasız çalışıyorum': 'Работаю без столов',
  'Pazartesi saatini her güne uygula': 'Применить часы понедельника ко всем дням',
  'Satışları gör': 'Посмотреть продажи',
  'Yazıcıyı dene': 'Проверить принтер',
};

export default dict;
