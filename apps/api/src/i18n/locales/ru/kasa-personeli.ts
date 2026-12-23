// Sunucu sözlüğü: kasa-personeli (ru). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bu izin kasa personeline verilemez. Yalnız kasada kullanılan izinler şube kapsamında verilir.": "Это право нельзя выдать персоналу кассы. Можно выдать только права, используемые на кассе, в пределах филиала.",
  "Bu kayıt daha önce başka bilgilerle gönderilmiş. Formu yeniden açın.": "Эта запись уже отправлена с другими данными. Откройте форму заново.",
  "Bu kişinin satış, mesai ya da ödeme kaydı var. Silmek yerine işten ayrılışını kaydedin.": "У этого человека есть записи о продажах, рабочем времени или выплатах. Оформите увольнение вместо удаления.",
  "Bu rol kasa personeline verilemez. Yalnız kasada kullanılan izinleri olan bir rol seçin.": "Эту роль нельзя назначить персоналу кассы. Выберите роль, в которой есть только права для работы на кассе.",
  "Bu şubede en çok {sinir} etkin kasa personeli olabilir.": "В этом филиале может быть не более {sinir} активных сотрудников кассы.",
  "Bu şubede kasa personeli ekleme yetkiniz yok.": "У вас нет прав добавлять персонал кассы в этом филиале.",
  "Kasa personeli en çok {sinir} şubeye bağlanabilir.": "Персонал кассы можно привязать не более чем к {sinir} филиалам.",
  "Kasa personeli yalnız şubeye bağlanır.": "Персонал кассы можно привязать только к филиалам.",
  "Panel üyesi adını kendi hesabından değiştirir.": "Участники панели меняют своё имя в собственной учётной записи.",
  "Şube bulunamadı ya da kapatılmış.": "Филиал не найден или закрыт.",
  "Ad geçersiz karakter içeriyor.": "Имя содержит недопустимый символ.",
  "Bu kişinin izin, ücret, belge ya da görev kaydı var. Silmek yerine işten ayrılışını kaydedin.": "У этого человека есть записи об отпуске, оплате, документах или задачах. Оформите уход вместо удаления.",
  "Kişinin işten ayrılışı az önce kaydedildi. Sayfayı yenileyip yeniden deneyin.": "Уход этого человека только что оформлен. Обновите страницу и повторите попытку.",
  "Şu anda başka personel ve PIN işlemleri sürüyor. Biraz sonra yeniden deneyin.": "Сейчас выполняются другие изменения персонала и PIN-кодов. Повторите попытку чуть позже.",
  "Kişinin bilgileri siz düzenlerken değişti. Sayfayı yenileyip yeniden deneyin.": "Данные этого человека изменились, пока вы их редактировали. Обновите страницу и повторите попытку.",
  "Kişinin çalıştığı şubelerden birinde PIN yönetme yetkiniz yok; kişiyi o şubeden çıkaramazsınız.": "У вас нет права управлять PIN-кодами в одном из филиалов этого человека, поэтому убрать его из этого филиала нельзя.",
  "Başka bir şube": "Другой филиал",
  "Bu kişinin yetkileri sizinkinden geniş. PIN'ini kendisi ya da daha yetkili bir yönetici belirleyebilir.": "У этого сотрудника права шире Ваших. PIN может задать он сам или руководитель с более широкими правами.",
  "Bu kişinin işten ayrılışı kayıtlı. Yeniden çalışacaksa kişi kartından yeniden işe alın.": "Уход этого сотрудника зарегистрирован. Если он снова будет работать, примите его обратно в его карточке.",
  "Bu kişi yetkiniz dışındaki bir şubede de çalışıyor. Bu işlemi bütün şubelerini yöneten biri yapabilir.": "Этот сотрудник работает и в филиале вне Ваших прав. Это может сделать тот, кто управляет всеми его филиалами.",
  "Bu kişinin yetkileri sizinkinden geniş. Bu değişikliği daha yetkili bir yönetici yapabilir.": "У этого человека более широкие права, чем у вас. Это изменение может внести руководитель с более широкими правами.",
  "Bu rolün izinleri sizinkinden geniş. Bu rolü daha yetkili bir yönetici değiştirebilir ya da silebilir.": "У этой роли более широкие права, чем у вас. Изменить или удалить её может руководитель с более широкими правами.",
  "Bu kişinin kapanmamış kurye vardiyası var. Önce satış ekranında paketleri sonuçlandırın, elindeki nakdi teslim alıp vardiyayı kapatın.": "У этого человека есть незакрытая курьерская смена. Сначала завершите доставки на экране продаж, примите у него наличные и закройте смену.",
  "Bu roldeki {sayi} kişinin kapanmamış kurye vardiyası var. Önce satış ekranında paketleri sonuçlandırın, ellerindeki nakdi teslim alıp vardiyaları kapatın.": "Сотрудников этой роли с незакрытой курьерской сменой: {sayi}. Сначала завершите доставки на экране продаж, примите у них наличные и закройте смены.",
};

export default sozluk;
