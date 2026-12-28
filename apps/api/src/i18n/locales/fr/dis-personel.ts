// Sunucu sözlüğü: dis-personel (fr). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Personel yazan anahtarı yalnız kişileri ve satış ekranını yönetebilen biri açabilir.": "Seule une personne pouvant gérer les membres et la caisse peut créer une clé qui écrit le personnel.",
  "Personel yazma izni yalnız \"okuma ve yazma\" anahtarına verilir.": "L'autorisation d'écrire le personnel n'est donnée qu'à une clé « lecture et écriture ».",
  "Aynı externalId bir istekte bir kez gönderilir.": "Chaque externalId ne peut être envoyé qu'une fois par requête.",
  "Anahtarı açan kişinin personel yönetme yetkisi kalmamış. Yetkisi olan biri anahtarı yenilemeli.": "La personne qui a créé cette clé n'a plus le droit de gérer le personnel. Une personne autorisée doit renouveler la clé.",
  "Yeni kişide fullName, roleId ve branchIds gerekir.": "Une nouvelle personne nécessite fullName, roleId et branchIds.",
  "Kişinin şubelerinden biri bu anahtarın kapsamı dışında.": "L'un des établissements de cette personne est hors du périmètre de cette clé.",
  "Panele giren kişi dışarıdan değiştirilmez; panelden düzenleyin.": "Une personne qui se connecte au panneau ne peut pas être modifiée de l'extérieur ; modifiez-la dans le panneau.",
  "Bu kod ya da bu kişi daha önce başka bir kayıtla eşleştirilmiş.": "Ce code ou cette personne est déjà associé à un autre enregistrement.",
  "Kasa personeli dış programın koduna bağlandı": "Personnel de caisse lié au code du programme externe",
  "Kasa açılışı": "Ouverture de caisse",
  "Kasaya giriş": "Entrée d'espèces",
  "Kasadan çıkış": "Sortie d'espèces",
  "Kasadan teslim": "Remise d'espèces",
  "Gider": "Dépense",
  "Gider düzeltmesi": "Correction de dépense",
  "Gider silindi": "Dépense supprimée",
  "Kasa devri": "Passation de caisse",
  "Kurye nakdi bu kasaya alındı": "Espèces du livreur transférées vers cette caisse",
  "Ara sayım": "Comptage intermédiaire",
  "Ara rapor": "Rapport intermédiaire",
  "Gün sonu": "Clôture de la journée",
  "Gün yeniden açıldı": "Journée rouverte",
  "Eşleşmeyen satış açıklandı": "Vente non rapprochée expliquée",
};

export default sozluk;
