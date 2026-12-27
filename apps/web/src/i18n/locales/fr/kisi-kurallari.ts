import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Satış ekranı PIN\'i kaldırılan kişi sayısı: {n}. Bu kişiler yeni PIN\'lerini Hesabım sayfasından kendileri belirlemeli.': 'Personnes dont le PIN d’écran de vente a été supprimé : {n}. Elles doivent définir elles-mêmes un nouveau PIN depuis la page Mon compte.',
  '{kisi} adlı kişinin satış ekranı PIN\'i kaldırıldı. Yeni PIN\'ini Hesabım sayfasından kendisi belirlemeli.': 'Le PIN d’écran de vente de {kisi} a été supprimé. Cette personne doit définir elle-même un nouveau PIN depuis la page Mon compte.',
  'Satış ekranı PIN\'iniz kaldırıldı. Satış ekranına girmek için Hesabım sayfasından yeni PIN\'inizi belirleyin.': 'Votre PIN d’écran de vente a été supprimé. Pour utiliser l’écran de vente, définissez un nouveau PIN depuis la page Mon compte.',
  'Bu roldeki kişi satış ekranı PIN\'ini kendisi belirler (Hesabım sayfasından).': 'Les personnes ayant ce rôle définissent elles-mêmes leur PIN d’écran de vente (depuis la page Mon compte).',
  'Ekibe katıldınız': 'Vous avez rejoint l’équipe',
  'Durumu düzenle': 'Modifier le statut',
  'Başka bir şubede de açık adisyonu var.': 'Il y a aussi des additions ouvertes dans une autre succursale.',
  'Açık kurye vardiyası': 'Service de livraison en cours',
  'Üzerinde nakit var': 'Détient des espèces',
  'Paket: {n}': 'Livraisons : {n}',
  'Kuryede nakit ya da paket varsa önce satış ekranında paketleri sonuçlandırın, nakdi teslim alıp vardiyayı kapatın.': 'Si le livreur a des espèces ou des livraisons, terminez d’abord les livraisons sur l’écran de vente, récupérez les espèces et clôturez le service.',
  'Açık işler kontrol edilemedi. Pasife almadan önce kasayı ve mesaiyi kontrol edin.': 'Impossible de vérifier les opérations en cours. Vérifiez la caisse et les heures de travail avant de désactiver la personne.',
  'Pasife almadan önce kasaları sayın ve çevrimdışı işlemleri eşitleyin.': 'Comptez les caisses et synchronisez les opérations hors ligne avant de désactiver la personne.',
  'Satış ekranı PIN\'i durur; kişi yeniden etkinleşince geçerli olur.': 'Le PIN d’écran de vente est conservé ; il sera de nouveau valable quand la personne sera réactivée.',
};

export default dict;
