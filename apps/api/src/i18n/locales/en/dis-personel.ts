// Sunucu sözlüğü: dis-personel (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Personel yazan anahtarı yalnız kişileri ve satış ekranını yönetebilen biri açabilir.": "Only someone who can manage people and the point of sale can create a key that writes staff.",
  "Personel yazma izni yalnız \"okuma ve yazma\" anahtarına verilir.": "The staff write permission can only be given to a \"read and write\" key.",
  "Aynı externalId bir istekte bir kez gönderilir.": "Each externalId may be sent only once per request.",
  "Anahtarı açan kişinin personel yönetme yetkisi kalmamış. Yetkisi olan biri anahtarı yenilemeli.": "The person who created this key no longer has permission to manage staff. Someone who does must renew the key.",
  "Yeni kişide fullName, roleId ve branchIds gerekir.": "A new person needs fullName, roleId and branchIds.",
  "Kişinin şubelerinden biri bu anahtarın kapsamı dışında.": "One of this person's branches is outside the scope of this key.",
  "Panele giren kişi dışarıdan değiştirilmez; panelden düzenleyin.": "A person who signs in to the panel cannot be changed from outside; edit them in the panel.",
  "Bu kod ya da bu kişi daha önce başka bir kayıtla eşleştirilmiş.": "This code or this person is already matched with another record.",
  "Kasa personeli dış programın koduna bağlandı": "Till staff member linked to the external program's code",
  "Kasa açılışı": "Till opened",
  "Kasaya giriş": "Cash in",
  "Kasadan çıkış": "Cash out",
  "Kasadan teslim": "Cash drop",
  "Gider": "Expense",
  "Gider düzeltmesi": "Expense correction",
  "Gider silindi": "Expense deleted",
  "Kasa devri": "Till handover",
  "Kurye nakdi bu kasaya alındı": "Courier cash moved to this till",
  "Ara sayım": "Interim count",
  "Ara rapor": "Interim report",
  "Gün sonu": "End of day",
  "Gün yeniden açıldı": "Day reopened",
  "Eşleşmeyen satış açıklandı": "Unmatched sale explained",
};

export default sozluk;
