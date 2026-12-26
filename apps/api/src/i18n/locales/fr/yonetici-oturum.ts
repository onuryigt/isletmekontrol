// Sunucu sözlüğü: yonetici-oturum (fr). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bu işlem kendiniz için yapılamaz.": "Impossible pour vous-même.",
  "Bu kişi kaydedilemedi. Biraz sonra yeniden deneyin.": "Cette personne n'a pas pu être enregistrée. Réessayez dans un instant.",
  "Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.": "Seul un titulaire du compte peut faire cela pour un titulaire.",
  "Oturumunuz kapatıldı": "Votre session a été fermée",
  "Yöneticiniz": "Votre responsable",
  "{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.": "{ad} a fermé toutes vos sessions sur ce compte. Vous pouvez vous reconnecter.",
  "{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.": "{ad} a fermé votre session sur cet appareil : {cihaz}. Vous pouvez vous reconnecter.",
};

export default sozluk;
