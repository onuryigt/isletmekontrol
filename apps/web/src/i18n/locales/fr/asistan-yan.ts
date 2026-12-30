// Panel dili: fr sözlüğü, "asistan-yan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Asistan genişliği': 'Largeur de l’assistant',
  'Asistan yanıtı': 'Réponse de l’assistant',
  'Bağladıktan sonra asistana bunlar gibi sorabilirsiniz. Yanıt sizin yetkinizdeki veriden gelir.': 'Une fois connecté, vous pouvez poser ce type de questions à l’assistant. La réponse vient des données auxquelles vous avez accès.',
  'Başka mikrofon kullanmak için tarayıcının site ayarlarından seçin.': 'Pour utiliser un autre micro, choisissez-le dans les paramètres du site du navigateur.',
  'Dinlemeyi bitir': 'Arrêter l’écoute',
  'Dosya hazırlanamadı': 'Le fichier n’a pas pu être préparé',
  'Grafik: PNG': 'Graphique : PNG',
  'Grafik: SVG': 'Graphique : SVG',
  'Konuşun; çubuk hareket ediyorsa mikrofon çalışıyor. Ses kaydedilmez.': 'Parlez : si la barre bouge, le micro fonctionne. Rien n’est enregistré.',
  'Kullanılıyor': 'Utilisé',
  'Mikrofon {n}': 'Micro {n}',
  'Mikrofon açılamadı. Tarayıcı izinlerini denetleyin.': 'Impossible d’ouvrir le micro. Vérifiez les autorisations du navigateur.',
  'Mikrofon bulunamadı. Mikrofonun takılı ve açık olduğunu denetleyin.': 'Aucun micro trouvé. Vérifiez qu’il est branché et allumé.',
  'Mikrofon izni verilmedi. Tarayıcının adres çubuğundaki izinlerden mikrofonu açıp yeniden deneyin.': 'L’accès au micro n’a pas été autorisé. Autorisez-le dans la barre d’adresse du navigateur, puis réessayez.',
  'Mikrofonlar': 'Micros',
  'Mikrofonu başka bir program kullanıyor. O programı kapatıp yeniden deneyin.': 'Un autre programme utilise le micro. Fermez-le, puis réessayez.',
  'Mikrofonu dene': 'Tester le micro',
  'Örnek sorular': 'Exemples de questions',
  'Ses duyulmadı. Mikrofona yaklaşıp yeniden deneyin.': 'Aucun son détecté. Rapprochez-vous du micro et réessayez.',
  'Ses seviyesi': 'Niveau sonore',
  'Sesle yazma durdu. Yeniden deneyin ya da sorunuzu yazın.': 'La saisie vocale s’est arrêtée. Réessayez ou écrivez votre question.',
  'Sesle yazma için internet bağlantısı gerekiyor. Bağlantıyı denetleyip yeniden deneyin.': 'La saisie vocale nécessite une connexion Internet. Vérifiez la connexion et réessayez.',
  'Tablo: CSV': 'Tableau : CSV',
  'Tablo: Excel': 'Tableau : Excel',
  'Tarayıcınız bu dilde sesle yazmayı desteklemiyor. Başka bir konuşma dili seçin ya da sorunuzu yazın.': 'Votre navigateur ne prend pas en charge la saisie vocale dans cette langue. Choisissez une autre langue de dictée ou saisissez votre question.',
  'Tarayıcınız sesle yazmaya izin vermiyor. Sorunuzu yazarak sorabilirsiniz.': 'Votre navigateur n’autorise pas la saisie vocale. Vous pouvez écrire votre question.',
  'Yanda açık tut': 'Garder ouvert sur le côté',
  'Yandan ayır': 'Détacher du côté',
  'Yanıtı indir': 'Télécharger la réponse',
};

export default dict;
