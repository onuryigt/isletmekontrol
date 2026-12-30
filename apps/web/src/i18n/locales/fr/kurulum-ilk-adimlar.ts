// Panel dili: fr sözlüğü, "kurulum-ilk-adimlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{gün} kapalı': '{gün} fermé',
  '{zaman} itibarıyla satışlarınız raporlarınıza işleniyor. Hayırlı olsun!': 'Depuis le {zaman}, vos ventes alimentent vos rapports. Félicitations !',
  'Bu bağlantının süresi dolmuş ya da bağlantı daha önce kullanılmış. Yeni bir bağlantı isteyin.': 'Ce lien a expiré ou a déjà été utilisé. Demandez un nouveau lien.',
  'Bu saatler öneridir. Kontrol edip kaydedin.': 'Ces horaires sont une suggestion. Vérifiez-les et enregistrez.',
  'Henüz masa eklenmedi. Masalı satış için bölüm ve masaları ekleyin; masasız çalışıyorsanız masalı satışı kapatın.': 'Aucune table ajoutée pour l’instant. Ajoutez des salles et des tables pour le service à table, ou désactivez-le si vous travaillez sans tables.',
  'Hiç çıktı vermemiş yazıcı: {n}. Satıştan önce deneme çıktısı alın.': 'Imprimantes n’ayant jamais imprimé : {n}. Faites une impression de test avant de vendre.',
  'İlk satışınız kaydedildi': 'Votre première vente est enregistrée',
  'İşletmenizin kurulumu sürüyor. Bazı bilgiler ve ekranlar henüz hazır olmayabilir.': 'Votre établissement est en cours de configuration. Certaines informations et certains écrans ne sont peut-être pas encore prêts.',
  'Kutlamayı kapat': 'Fermer la félicitation',
  'Masasız çalışıyorum': 'Je travaille sans tables',
  'Pazartesi saatini her güne uygula': 'Appliquer les horaires du lundi à tous les jours',
  'Satışları gör': 'Voir les ventes',
  'Yazıcıyı dene': 'Tester l’imprimante',
};

export default dict;
