// Sunucu sözlüğü: yonetici-oturum (ar). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bu işlem kendiniz için yapılamaz. Kendi oturumlarınızı Hesabım sayfasından yönetin.": "لا يمكن تنفيذ ذلك لنفسك. أدر جلساتك من صفحة حسابي.",
  "Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.": "لا يمكن تنفيذ ذلك على مالك الحساب إلا من مالك الحساب.",
  "Oturumunuz kapatıldı": "تم إغلاق جلستك",
  "Yöneticiniz": "مديرك",
  "{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.": "أغلق {ad} جميع جلساتك في هذا الحساب. يمكنك تسجيل الدخول مجددًا.",
  "{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.": "أغلق {ad} جلستك على هذا الجهاز: {cihaz}. يمكنك تسجيل الدخول مجددًا.",
};

export default sozluk;
