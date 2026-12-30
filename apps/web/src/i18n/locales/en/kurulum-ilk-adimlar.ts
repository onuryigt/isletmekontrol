// Panel dili: en sözlüğü, "kurulum-ilk-adimlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{gün} kapalı': '{gün} closed',
  '{zaman} itibarıyla satışlarınız raporlarınıza işleniyor. Hayırlı olsun!': 'Your sales have been flowing into your reports since {zaman}. Congratulations!',
  'Bu bağlantının süresi dolmuş ya da bağlantı daha önce kullanılmış. Yeni bir bağlantı isteyin.': 'This link has expired or has already been used. Request a new link.',
  'Bu saatler öneridir. Kontrol edip kaydedin.': 'These hours are a suggestion. Check them and save.',
  'Henüz masa eklenmedi. Masalı satış için bölüm ve masaları ekleyin; masasız çalışıyorsanız masalı satışı kapatın.': 'No tables added yet. Add areas and tables for table service, or turn table service off if you work without tables.',
  'Hiç çıktı vermemiş yazıcı: {n}. Satıştan önce deneme çıktısı alın.': 'Printers that have never printed: {n}. Make a test print before you start selling.',
  'İlk satışınız kaydedildi': 'Your first sale is recorded',
  'İşletmenizin kurulumu sürüyor. Bazı bilgiler ve ekranlar henüz hazır olmayabilir.': 'Your business is still being set up. Some information and screens may not be ready yet.',
  'Kutlamayı kapat': 'Close celebration',
  'Masasız çalışıyorum': 'I work without tables',
  'Pazartesi saatini her güne uygula': 'Apply Monday\'s hours to every day',
  'Satışları gör': 'View sales',
  'Yazıcıyı dene': 'Test the printer',
};

export default dict;
