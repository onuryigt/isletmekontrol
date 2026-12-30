// Panel dili: en sözlüğü, "asistan-yan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Asistan genişliği': 'Assistant width',
  'Asistan yanıtı': 'Assistant answer',
  'Bağladıktan sonra asistana bunlar gibi sorabilirsiniz. Yanıt sizin yetkinizdeki veriden gelir.': 'Once connected, you can ask the assistant questions like these. Answers come from the data you have access to.',
  'Başka mikrofon kullanmak için tarayıcının site ayarlarından seçin.': 'To use another microphone, choose it in the browser’s site settings.',
  'Dinlemeyi bitir': 'Stop listening',
  'Dosya hazırlanamadı': 'The file could not be prepared',
  'Grafik: PNG': 'Chart: PNG',
  'Grafik: SVG': 'Chart: SVG',
  'Konuşun; çubuk hareket ediyorsa mikrofon çalışıyor. Ses kaydedilmez.': 'Speak: if the bar moves, the microphone works. Nothing is recorded.',
  'Kullanılıyor': 'In use',
  'Mikrofon {n}': 'Microphone {n}',
  'Mikrofon açılamadı. Tarayıcı izinlerini denetleyin.': 'The microphone could not be opened. Check the browser permissions.',
  'Mikrofon bulunamadı. Mikrofonun takılı ve açık olduğunu denetleyin.': 'No microphone found. Check that it is plugged in and switched on.',
  'Mikrofon izni verilmedi. Tarayıcının adres çubuğundaki izinlerden mikrofonu açıp yeniden deneyin.': 'Microphone access was not allowed. Allow it from the permissions in the browser’s address bar and try again.',
  'Mikrofonlar': 'Microphones',
  'Mikrofonu başka bir program kullanıyor. O programı kapatıp yeniden deneyin.': 'Another program is using the microphone. Close it and try again.',
  'Mikrofonu dene': 'Test microphone',
  'Örnek sorular': 'Example questions',
  'Ses duyulmadı. Mikrofona yaklaşıp yeniden deneyin.': 'Nothing was heard. Move closer to the microphone and try again.',
  'Ses seviyesi': 'Sound level',
  'Sesle yazma durdu. Yeniden deneyin ya da sorunuzu yazın.': 'Voice input stopped. Try again or type your question.',
  'Sesle yazma için internet bağlantısı gerekiyor. Bağlantıyı denetleyip yeniden deneyin.': 'Voice input needs an internet connection. Check your connection and try again.',
  'Tablo: CSV': 'Table: CSV',
  'Tablo: Excel': 'Table: Excel',
  'Tarayıcınız bu dilde sesle yazmayı desteklemiyor. Başka bir konuşma dili seçin ya da sorunuzu yazın.': 'Your browser does not support voice input in this language. Choose another speaking language or type your question.',
  'Tarayıcınız sesle yazmaya izin vermiyor. Sorunuzu yazarak sorabilirsiniz.': 'Your browser does not allow voice input. You can type your question instead.',
  'Yanda açık tut': 'Keep open at the side',
  'Yandan ayır': 'Unpin from the side',
  'Yanıtı indir': 'Download answer',
};

export default dict;
