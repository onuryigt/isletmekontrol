// Sunucu sözlüğü: yonetici-oturum (es). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bu işlem kendiniz için yapılamaz.": "No puede hacer esto con su propia cuenta.",
  "Bu kişi kaydedilemedi. Biraz sonra yeniden deneyin.": "No se pudo guardar a esta persona. Inténtelo de nuevo en un momento.",
  "Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.": "Solo un titular de la cuenta puede hacer esto con otro titular.",
  "Oturumunuz kapatıldı": "Se cerró su sesión",
  "Yöneticiniz": "Su responsable",
  "{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.": "{ad} cerró todas sus sesiones en esta cuenta. Puede volver a iniciar sesión.",
  "{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.": "{ad} cerró su sesión en este dispositivo: {cihaz}. Puede volver a iniciar sesión.",
};

export default sozluk;
