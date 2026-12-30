// Panel dili: de sözlüğü, "asistan-yan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Asistan genişliği': 'Breite des Assistenten',
  'Asistan yanıtı': 'Antwort des Assistenten',
  'Bağladıktan sonra asistana bunlar gibi sorabilirsiniz. Yanıt sizin yetkinizdeki veriden gelir.': 'Nach dem Verbinden können Sie dem Assistenten solche Fragen stellen. Die Antwort stammt aus den Daten, auf die Sie Zugriff haben.',
  'Başka mikrofon kullanmak için tarayıcının site ayarlarından seçin.': 'Ein anderes Mikrofon wählen Sie in den Website-Einstellungen des Browsers.',
  'Dinlemeyi bitir': 'Zuhören beenden',
  'Dosya hazırlanamadı': 'Datei konnte nicht erstellt werden',
  'Grafik: PNG': 'Diagramm: PNG',
  'Grafik: SVG': 'Diagramm: SVG',
  'Konuşun; çubuk hareket ediyorsa mikrofon çalışıyor. Ses kaydedilmez.': 'Sprechen Sie: Bewegt sich der Balken, funktioniert das Mikrofon. Es wird nichts aufgezeichnet.',
  'Kullanılıyor': 'Wird verwendet',
  'Mikrofon {n}': 'Mikrofon {n}',
  'Mikrofon açılamadı. Tarayıcı izinlerini denetleyin.': 'Das Mikrofon konnte nicht geöffnet werden. Prüfen Sie die Browserberechtigungen.',
  'Mikrofon bulunamadı. Mikrofonun takılı ve açık olduğunu denetleyin.': 'Kein Mikrofon gefunden. Prüfen Sie, ob es angeschlossen und eingeschaltet ist.',
  'Mikrofon izni verilmedi. Tarayıcının adres çubuğundaki izinlerden mikrofonu açıp yeniden deneyin.': 'Der Mikrofonzugriff wurde nicht erlaubt. Erlauben Sie ihn über die Berechtigungen in der Adressleiste und versuchen Sie es erneut.',
  'Mikrofonlar': 'Mikrofone',
  'Mikrofonu başka bir program kullanıyor. O programı kapatıp yeniden deneyin.': 'Ein anderes Programm verwendet das Mikrofon. Schließen Sie es und versuchen Sie es erneut.',
  'Mikrofonu dene': 'Mikrofon testen',
  'Örnek sorular': 'Beispielfragen',
  'Ses duyulmadı. Mikrofona yaklaşıp yeniden deneyin.': 'Es war nichts zu hören. Gehen Sie näher ans Mikrofon und versuchen Sie es erneut.',
  'Ses seviyesi': 'Lautstärkepegel',
  'Sesle yazma durdu. Yeniden deneyin ya da sorunuzu yazın.': 'Die Spracheingabe wurde beendet. Versuchen Sie es erneut oder tippen Sie Ihre Frage.',
  'Sesle yazma için internet bağlantısı gerekiyor. Bağlantıyı denetleyip yeniden deneyin.': 'Die Spracheingabe braucht eine Internetverbindung. Prüfen Sie die Verbindung und versuchen Sie es erneut.',
  'Tablo: CSV': 'Tabelle: CSV',
  'Tablo: Excel': 'Tabelle: Excel',
  'Tarayıcınız bu dilde sesle yazmayı desteklemiyor. Başka bir konuşma dili seçin ya da sorunuzu yazın.': 'Ihr Browser unterstützt die Spracheingabe in dieser Sprache nicht. Wählen Sie eine andere Sprechsprache oder tippen Sie Ihre Frage.',
  'Tarayıcınız sesle yazmaya izin vermiyor. Sorunuzu yazarak sorabilirsiniz.': 'Ihr Browser erlaubt keine Spracheingabe. Sie können Ihre Frage tippen.',
  'Yanda açık tut': 'Seitlich geöffnet halten',
  'Yandan ayır': 'Seitliche Anheftung lösen',
  'Yanıtı indir': 'Antwort herunterladen',
};

export default dict;
