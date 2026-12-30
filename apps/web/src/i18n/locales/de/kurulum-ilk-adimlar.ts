// Panel dili: de sözlüğü, "kurulum-ilk-adimlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{gün} kapalı': '{gün} geschlossen',
  '{zaman} itibarıyla satışlarınız raporlarınıza işleniyor. Hayırlı olsun!': 'Seit {zaman} fließen Ihre Verkäufe in Ihre Berichte ein. Herzlichen Glückwunsch!',
  'Bu bağlantının süresi dolmuş ya da bağlantı daha önce kullanılmış. Yeni bir bağlantı isteyin.': 'Dieser Link ist abgelaufen oder wurde bereits verwendet. Fordern Sie einen neuen Link an.',
  'Bu saatler öneridir. Kontrol edip kaydedin.': 'Diese Zeiten sind ein Vorschlag. Prüfen und speichern Sie sie.',
  'Henüz masa eklenmedi. Masalı satış için bölüm ve masaları ekleyin; masasız çalışıyorsanız masalı satışı kapatın.': 'Noch keine Tische angelegt. Legen Sie Bereiche und Tische für den Tischservice an oder schalten Sie ihn aus, wenn Sie ohne Tische arbeiten.',
  'Hiç çıktı vermemiş yazıcı: {n}. Satıştan önce deneme çıktısı alın.': 'Drucker, die noch nie gedruckt haben: {n}. Machen Sie vor dem Verkauf einen Testdruck.',
  'İlk satışınız kaydedildi': 'Ihr erster Verkauf ist erfasst',
  'İşletmenizin kurulumu sürüyor. Bazı bilgiler ve ekranlar henüz hazır olmayabilir.': 'Ihr Betrieb wird noch eingerichtet. Einige Angaben und Bildschirme sind möglicherweise noch nicht bereit.',
  'Kutlamayı kapat': 'Glückwunsch schließen',
  'Masasız çalışıyorum': 'Ich arbeite ohne Tische',
  'Pazartesi saatini her güne uygula': 'Montagszeiten für alle Tage übernehmen',
  'Satışları gör': 'Verkäufe ansehen',
  'Yazıcıyı dene': 'Drucker testen',
};

export default dict;
