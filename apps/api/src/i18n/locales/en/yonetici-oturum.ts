// Sunucu sözlüğü: yonetici-oturum (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bu işlem kendiniz için yapılamaz.": "You cannot do this for yourself.",
  "Bu kişi kaydedilemedi. Biraz sonra yeniden deneyin.": "This person could not be saved. Try again shortly.",
  "Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.": "Only an account owner can do this to an account owner.",
  "Oturumunuz kapatıldı": "Your session was closed",
  "Yöneticiniz": "Your manager",
  "{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.": "{ad} closed all your sessions in this account. You can sign in again.",
  "{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.": "{ad} closed your session on this device: {cihaz}. You can sign in again.",
};

export default sozluk;
