// Sunucu sözlüğü: dis-personel (ru). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Personel yazan anahtarı yalnız kişileri ve satış ekranını yönetebilen biri açabilir.": "Ключ с правом записи персонала может создать только тот, кто управляет людьми и кассой.",
  "Personel yazma izni yalnız \"okuma ve yazma\" anahtarına verilir.": "Право записи персонала даётся только ключу «чтение и запись».",
  "Aynı externalId bir istekte bir kez gönderilir.": "Каждый externalId передаётся в запросе один раз.",
  "Anahtarı açan kişinin personel yönetme yetkisi kalmamış. Yetkisi olan biri anahtarı yenilemeli.": "У создавшего ключ больше нет права управлять персоналом. Ключ должен обновить сотрудник с этим правом.",
  "Yeni kişide fullName, roleId ve branchIds gerekir.": "Для нового сотрудника нужны fullName, roleId и branchIds.",
  "Kişinin şubelerinden biri bu anahtarın kapsamı dışında.": "Один из филиалов сотрудника вне области действия этого ключа.",
  "Panele giren kişi dışarıdan değiştirilmez; panelden düzenleyin.": "Сотрудника с доступом к панели нельзя изменить извне; измените его в панели.",
  "Bu kod ya da bu kişi daha önce başka bir kayıtla eşleştirilmiş.": "Этот код или этот сотрудник уже связан с другой записью.",
  "Kasa personeli dış programın koduna bağlandı": "Кассовый сотрудник связан с кодом внешней программы",
  "Kasa açılışı": "Открытие кассы",
  "Kasaya giriş": "Внесение в кассу",
  "Kasadan çıkış": "Изъятие из кассы",
  "Kasadan teslim": "Сдача наличных",
  "Gider": "Расход",
  "Gider düzeltmesi": "Исправление расхода",
  "Gider silindi": "Расход удалён",
  "Kasa devri": "Передача кассы",
  "Kurye nakdi bu kasaya alındı": "Наличные курьера переведены в эту кассу",
  "Ara sayım": "Промежуточный пересчёт",
  "Ara rapor": "Промежуточный отчёт",
  "Gün sonu": "Закрытие дня",
  "Gün yeniden açıldı": "День открыт повторно",
  "Eşleşmeyen satış açıklandı": "Несопоставленная продажа объяснена",
};

export default sozluk;
