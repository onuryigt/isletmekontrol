// Sunucu sözlüğü: yonetici-oturum (ru). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bağlantı geçersiz ya da süresi doldu. Yöneticinizden yenisini isteyin.": "Ссылка недействительна или устарела. Попросите у руководителя новую.",
  "Bu ayarı kendiniz için değiştiremezsiniz. Yöneticinize başvurun.": "Нельзя изменить эту настройку для себя. Обратитесь к руководителю.",
  "Bu e-posta kullanılıyor. Başka bir e-posta yazın.": "Этот адрес уже используется. Введите другой.",
  "Bu işlem için yeniden giriş yapın.": "Войдите заново, чтобы сделать это.",
  "Bu işlem kendiniz için yapılamaz.": "Это нельзя сделать для себя.",
  "Bu kişi PIN kullanamaz; kasaya telefonundan QR onayıyla girer.": "Этот сотрудник не может использовать PIN; он входит на кассу, подтверждая QR-код на телефоне.",
  "Bu kişi kasaya yalnız QR ile giriyor. PIN vermek için önce bu ayarı kapatın.": "Этот сотрудник входит на кассу только по QR. Отключите эту настройку, прежде чем выдать PIN.",
  "Bu kişi kaydedilemedi. Biraz sonra yeniden deneyin.": "Не удалось сохранить данные этого человека. Повторите чуть позже.",
  "Bu kişi panele girmiyor; gösterilecek bir panel yok.": "Этот сотрудник не пользуется панелью, показывать нечего.",
  "Bu kişinin telefonda girişi yok. Önce telefonunu bağlayın.": "У этого сотрудника нет входа с телефона. Сначала привяжите его телефон.",
  "Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.": "Для владельца аккаунта это может сделать только владелец.",
  "Kasada onaylayacak kimse yok. Uzaktan onay isteyin. Onaylayabilecek: {adlar} ve {adet} kişi daha.": "На кассе некому подтвердить. Запросите удалённое подтверждение. Могут подтвердить: {adlar} и ещё {adet}.",
  "Kasada onaylayacak kimse yok. Uzaktan onay isteyin. Onaylayabilecek: {adlar}.": "На кассе некому подтвердить. Запросите удалённое подтверждение. Могут подтвердить: {adlar}.",
  "Kasaya artık QR ile gireceksiniz": "Теперь вы входите на кассу по QR",
  "Kasaya yeniden PIN ile girebilirsiniz": "Вы снова можете входить на кассу по PIN",
  "Oturumunuz kapatıldı": "Ваш сеанс завершён",
  "PIN'iniz kaldırıldı. Kasadaki QR kodunu telefonunuzla okutun.": "Ваш PIN удалён. Отсканируйте QR-код на кассе телефоном.",
  "Parola hatalı.": "Неверный пароль.",
  "Pasif kişinin telefonu bağlanamaz. Önce kişiyi etkinleştirin.": "Нельзя привязать телефон неактивного сотрудника. Сначала активируйте его.",
  "Yeni PIN'inizi belirleyin ya da yöneticinizden isteyin.": "Задайте новый PIN или попросите его у руководителя.",
  "Yöneticiniz": "Ваш руководитель",
  "{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.": "{ad} завершил(а) все ваши сеансы в этом аккаунте. Вы можете войти снова.",
  "{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.": "{ad} завершил(а) ваш сеанс на устройстве: {cihaz}. Вы можете войти снова.",
  "Çok fazla hatalı parola denendi. E-posta ve parolanızla giriş yapın ya da yarın yeniden deneyin.": "Слишком много неверных паролей. Войдите по электронной почте и паролю или попробуйте завтра.",
};

export default sozluk;
