// Sunucu sözlüğü: yonetici-oturum (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bağlantı geçersiz ya da süresi doldu. Yöneticinizden yenisini isteyin.": "This link is invalid or has expired. Ask your manager for a new one.",
  "Bu ayarı kendiniz için değiştiremezsiniz. Yöneticinize başvurun.": "You cannot change this setting for yourself. Ask your manager.",
  "Bu e-posta kullanılıyor. Başka bir e-posta yazın.": "This email is already in use. Enter another one.",
  "Bu işlem için yeniden giriş yapın.": "Sign in again to do this.",
  "Bu işlem kendiniz için yapılamaz.": "You cannot do this for yourself.",
  "Bu kişi PIN kullanamaz; kasaya telefonundan QR onayıyla girer.": "This person cannot use a PIN; they sign in at the till by confirming the QR code on their phone.",
  "Bu kişi kasaya yalnız QR ile giriyor. PIN vermek için önce bu ayarı kapatın.": "This person signs in at the till with QR only. Turn this setting off before giving a PIN.",
  "Bu kişi kaydedilemedi. Biraz sonra yeniden deneyin.": "This person could not be saved. Try again shortly.",
  "Bu kişi panele girmiyor; gösterilecek bir panel yok.": "This person does not use the panel, so there is nothing to show.",
  "Bu kişinin telefonda girişi yok. Önce telefonunu bağlayın.": "This person has no phone sign-in. Link their phone first.",
  "Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.": "Only an account owner can do this to an account owner.",
  "Kasada onaylayacak kimse yok. Uzaktan onay isteyin. Onaylayabilecek: {adlar} ve {adet} kişi daha.": "No one can approve at the till. Request remote approval. Can approve: {adlar} and {adet} more.",
  "Kasada onaylayacak kimse yok. Uzaktan onay isteyin. Onaylayabilecek: {adlar}.": "No one can approve at the till. Request remote approval. Can approve: {adlar}.",
  "Kasaya artık QR ile gireceksiniz": "You now sign in at the till with QR",
  "Kasaya yeniden PIN ile girebilirsiniz": "You can sign in at the till with a PIN again",
  "Oturumunuz kapatıldı": "Your session was closed",
  "PIN'iniz kaldırıldı. Kasadaki QR kodunu telefonunuzla okutun.": "Your PIN was removed. Scan the QR code on the till with your phone.",
  "Parola hatalı.": "Wrong password.",
  "Pasif kişinin telefonu bağlanamaz. Önce kişiyi etkinleştirin.": "You cannot link a phone for an inactive person. Activate them first.",
  "Yeni PIN'inizi belirleyin ya da yöneticinizden isteyin.": "Set a new PIN or ask your manager for one.",
  "Yöneticiniz": "Your manager",
  "{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.": "{ad} closed all your sessions in this account. You can sign in again.",
  "{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.": "{ad} closed your session on this device: {cihaz}. You can sign in again.",
  "Çok fazla hatalı parola denendi. E-posta ve parolanızla giriş yapın ya da yarın yeniden deneyin.": "Too many wrong passwords. Sign in with your email and password, or try again tomorrow.",
};

export default sozluk;
