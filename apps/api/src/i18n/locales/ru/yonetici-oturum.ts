// Sunucu sözlüğü: yonetici-oturum (ru). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bu işlem kendiniz için yapılamaz. Kendi oturumlarınızı Hesabım sayfasından yönetin.": "Это нельзя сделать для себя. Управляйте своими сеансами на странице «Мой аккаунт».",
  "Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.": "Для владельца аккаунта это может сделать только владелец.",
  "Oturumunuz kapatıldı": "Ваш сеанс завершён",
  "Yöneticiniz": "Ваш руководитель",
  "{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.": "{ad} завершил(а) все ваши сеансы в этом аккаунте. Вы можете войти снова.",
  "{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.": "{ad} завершил(а) ваш сеанс на устройстве: {cihaz}. Вы можете войти снова.",
};

export default sozluk;
