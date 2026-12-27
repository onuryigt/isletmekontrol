// Sunucu sözlüğü: yonetici-oturum (fr). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bağlantı geçersiz ya da süresi doldu. Yöneticinizden yenisini isteyin.": "Ce lien n'est pas valide ou a expiré. Demandez-en un nouveau à votre responsable.",
  "Bu ayarı kendiniz için değiştiremezsiniz. Yöneticinize başvurun.": "Vous ne pouvez pas modifier ce réglage pour vous-même. Adressez-vous à votre responsable.",
  "Bu e-posta kullanılıyor. Başka bir e-posta yazın.": "Cette adresse e-mail est déjà utilisée. Saisissez-en une autre.",
  "Bu işlem için yeniden giriş yapın.": "Reconnectez-vous pour effectuer cette action.",
  "Bu işlem kendiniz için yapılamaz.": "Impossible pour vous-même.",
  "Bu kişi PIN kullanamaz; kasaya telefonundan QR onayıyla girer.": "Cette personne ne peut pas utiliser de PIN ; elle se connecte à la caisse en confirmant le QR sur son téléphone.",
  "Bu kişi kasaya yalnız QR ile giriyor. PIN vermek için önce bu ayarı kapatın.": "Cette personne se connecte à la caisse uniquement par QR. Désactivez ce réglage avant d'attribuer un PIN.",
  "Bu kişi kaydedilemedi. Biraz sonra yeniden deneyin.": "Cette personne n'a pas pu être enregistrée. Réessayez dans un instant.",
  "Bu kişi panele girmiyor; gösterilecek bir panel yok.": "Cette personne n'utilise pas le panneau ; il n'y a rien à afficher.",
  "Bu kişinin telefonda girişi yok. Önce telefonunu bağlayın.": "Cette personne n'a pas d'accès sur téléphone. Associez d'abord son téléphone.",
  "Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.": "Seul un titulaire du compte peut faire cela pour un titulaire.",
  "Kasada onaylayacak kimse yok. Uzaktan onay isteyin. Onaylayabilecek: {adlar} ve {adet} kişi daha.": "Personne ne peut valider à la caisse. Demandez une validation à distance. Peuvent valider : {adlar} et {adet} autres.",
  "Kasada onaylayacak kimse yok. Uzaktan onay isteyin. Onaylayabilecek: {adlar}.": "Personne ne peut valider à la caisse. Demandez une validation à distance. Peuvent valider : {adlar}.",
  "Kasaya artık QR ile gireceksiniz": "Vous vous connectez désormais à la caisse par QR",
  "Kasaya yeniden PIN ile girebilirsiniz": "Vous pouvez de nouveau vous connecter à la caisse avec un PIN",
  "Oturumunuz kapatıldı": "Votre session a été fermée",
  "PIN'iniz kaldırıldı. Kasadaki QR kodunu telefonunuzla okutun.": "Votre PIN a été supprimé. Scannez le QR code de la caisse avec votre téléphone.",
  "Parola hatalı.": "Mot de passe incorrect.",
  "Pasif kişinin telefonu bağlanamaz. Önce kişiyi etkinleştirin.": "Impossible d'associer le téléphone d'une personne inactive. Activez-la d'abord.",
  "Yeni PIN'inizi belirleyin ya da yöneticinizden isteyin.": "Définissez un nouveau PIN ou demandez-en un à votre responsable.",
  "Yöneticiniz": "Votre responsable",
  "{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.": "{ad} a fermé toutes vos sessions sur ce compte. Vous pouvez vous reconnecter.",
  "{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.": "{ad} a fermé votre session sur cet appareil : {cihaz}. Vous pouvez vous reconnecter.",
  "Çok fazla hatalı parola denendi. E-posta ve parolanızla giriş yapın ya da yarın yeniden deneyin.": "Trop de mots de passe incorrects. Connectez-vous avec votre e-mail et votre mot de passe ou réessayez demain.",
};

export default sozluk;
