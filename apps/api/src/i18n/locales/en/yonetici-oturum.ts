// Sunucu sözlüğü: yonetici-oturum (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bu işlem kendiniz için yapılamaz. Kendi oturumlarınızı Hesabım sayfasından yönetin.": "You cannot do this for yourself. Manage your own sessions on the My account page.",
  "Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.": "Only an account owner can do this to an account owner.",
  "Oturumunuz kapatıldı": "Your session was closed",
  "Yöneticiniz": "Your manager",
  "{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.": "{ad} closed all your sessions in this account. You can sign in again.",
  "{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.": "{ad} closed your session on this device: {cihaz}. You can sign in again.",
};

export default sozluk;
