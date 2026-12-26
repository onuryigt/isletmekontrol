// Sunucu sözlüğü: yonetici-oturum (fr). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bu işlem kendiniz için yapılamaz. Kendi oturumlarınızı Hesabım sayfasından yönetin.": "Impossible pour vous-même. Gérez vos sessions depuis la page Mon compte.",
  "Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.": "Seul un titulaire du compte peut faire cela pour un titulaire.",
  "Oturumunuz kapatıldı": "Votre session a été fermée",
  "Yöneticiniz": "Votre responsable",
  "{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.": "{ad} a fermé toutes vos sessions sur ce compte. Vous pouvez vous reconnecter.",
  "{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.": "{ad} a fermé votre session sur cet appareil : {cihaz}. Vous pouvez vous reconnecter.",
};

export default sozluk;
