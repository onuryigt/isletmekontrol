// Sunucu sözlüğü: dis-personel (de). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Personel yazan anahtarı yalnız kişileri ve satış ekranını yönetebilen biri açabilir.": "Nur wer Personen und die Kasse verwalten darf, kann einen Schlüssel anlegen, der Personal schreibt.",
  "Personel yazma izni yalnız \"okuma ve yazma\" anahtarına verilir.": "Die Berechtigung zum Schreiben von Personal gibt es nur für Schlüssel mit „Lesen und Schreiben“.",
  "Aynı externalId bir istekte bir kez gönderilir.": "Jede externalId darf pro Anfrage nur einmal gesendet werden.",
  "Anahtarı açan kişinin personel yönetme yetkisi kalmamış. Yetkisi olan biri anahtarı yenilemeli.": "Die Person, die diesen Schlüssel angelegt hat, darf kein Personal mehr verwalten. Eine berechtigte Person muss den Schlüssel erneuern.",
  "Yeni kişide fullName, roleId ve branchIds gerekir.": "Für eine neue Person sind fullName, roleId und branchIds nötig.",
  "Kişinin şubelerinden biri bu anahtarın kapsamı dışında.": "Eine der Filialen dieser Person liegt außerhalb des Bereichs dieses Schlüssels.",
  "Panele giren kişi dışarıdan değiştirilmez; panelden düzenleyin.": "Personen mit Panel-Zugang können nicht von außen geändert werden; bearbeiten Sie sie im Panel.",
  "Bu kod ya da bu kişi daha önce başka bir kayıtla eşleştirilmiş.": "Dieser Code oder diese Person ist bereits einem anderen Datensatz zugeordnet.",
  "Kasa personeli dış programın koduna bağlandı": "Kassenpersonal mit dem Code des externen Programms verknüpft",
  "Kasa açılışı": "Kasse geöffnet",
  "Kasaya giriş": "Bareinlage",
  "Kasadan çıkış": "Barentnahme",
  "Kasadan teslim": "Bargeldabgabe",
  "Gider": "Ausgabe",
  "Gider düzeltmesi": "Ausgabe korrigiert",
  "Gider silindi": "Ausgabe gelöscht",
  "Kasa devri": "Kassenübergabe",
  "Kurye nakdi bu kasaya alındı": "Kurierbargeld in diese Kasse übernommen",
  "Ara sayım": "Zwischenzählung",
  "Ara rapor": "Zwischenbericht",
  "Gün sonu": "Tagesabschluss",
  "Gün yeniden açıldı": "Tag wieder geöffnet",
  "Eşleşmeyen satış açıklandı": "Nicht zugeordneter Verkauf erklärt",
};

export default sozluk;
