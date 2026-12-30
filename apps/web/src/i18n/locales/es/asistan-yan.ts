// Panel dili: es sözlüğü, "asistan-yan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Asistan genişliği': 'Ancho del asistente',
  'Asistan yanıtı': 'Respuesta del asistente',
  'Bağladıktan sonra asistana bunlar gibi sorabilirsiniz. Yanıt sizin yetkinizdeki veriden gelir.': 'Una vez conectado, puede hacer al asistente preguntas como estas. La respuesta sale de los datos a los que usted tiene acceso.',
  'Başka mikrofon kullanmak için tarayıcının site ayarlarından seçin.': 'Para usar otro micrófono, elíjalo en la configuración del sitio del navegador.',
  'Dinlemeyi bitir': 'Dejar de escuchar',
  'Dosya hazırlanamadı': 'No se pudo preparar el archivo',
  'Grafik: PNG': 'Gráfico: PNG',
  'Grafik: SVG': 'Gráfico: SVG',
  'Konuşun; çubuk hareket ediyorsa mikrofon çalışıyor. Ses kaydedilmez.': 'Hable: si la barra se mueve, el micrófono funciona. No se graba nada.',
  'Kullanılıyor': 'En uso',
  'Mikrofon {n}': 'Micrófono {n}',
  'Mikrofon açılamadı. Tarayıcı izinlerini denetleyin.': 'No se pudo abrir el micrófono. Revise los permisos del navegador.',
  'Mikrofon bulunamadı. Mikrofonun takılı ve açık olduğunu denetleyin.': 'No se encontró ningún micrófono. Compruebe que esté conectado y encendido.',
  'Mikrofon izni verilmedi. Tarayıcının adres çubuğundaki izinlerden mikrofonu açıp yeniden deneyin.': 'No se permitió el acceso al micrófono. Actívelo en los permisos de la barra de direcciones y vuelva a intentarlo.',
  'Mikrofonlar': 'Micrófonos',
  'Mikrofonu başka bir program kullanıyor. O programı kapatıp yeniden deneyin.': 'Otro programa está usando el micrófono. Ciérrelo y vuelva a intentarlo.',
  'Mikrofonu dene': 'Probar el micrófono',
  'Örnek sorular': 'Preguntas de ejemplo',
  'Ses duyulmadı. Mikrofona yaklaşıp yeniden deneyin.': 'No se oyó nada. Acérquese al micrófono y vuelva a intentarlo.',
  'Ses seviyesi': 'Nivel de sonido',
  'Sesle yazma durdu. Yeniden deneyin ya da sorunuzu yazın.': 'El dictado se detuvo. Vuelva a intentarlo o escriba su pregunta.',
  'Sesle yazma için internet bağlantısı gerekiyor. Bağlantıyı denetleyip yeniden deneyin.': 'El dictado necesita conexión a internet. Revise la conexión y vuelva a intentarlo.',
  'Tablo: CSV': 'Tabla: CSV',
  'Tablo: Excel': 'Tabla: Excel',
  'Tarayıcınız bu dilde sesle yazmayı desteklemiyor. Başka bir konuşma dili seçin ya da sorunuzu yazın.': 'Su navegador no admite el dictado en este idioma. Elija otro idioma de dictado o escriba su pregunta.',
  'Tarayıcınız sesle yazmaya izin vermiyor. Sorunuzu yazarak sorabilirsiniz.': 'Su navegador no permite el dictado. Puede escribir su pregunta.',
  'Yanda açık tut': 'Mantener abierto al lado',
  'Yandan ayır': 'Dejar de fijar al lado',
  'Yanıtı indir': 'Descargar respuesta',
};

export default dict;
