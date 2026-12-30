const sozluk: Record<string, string> = {
  "Fiş dökümü": "Расшифровка чеков",
  "Her fiş bir satırda: KDV oranı başına matrah ve vergi, ödeme tipi başına tutar. Muhasebeciye gönderilecek döküm; toplamı gün defteriyle aynıdır.": "Каждый чек в отдельной строке: база и налог по каждой ставке НДС, сумма по каждому виду оплаты. Для бухгалтера; итог совпадает с дневным журналом.",
  "KDV göndermeyen kasada vergi her fişte ayrı yuvarlanır; satırların toplamı alttaki toplamdan kuruş kadar ayrılabilir.": "Если касса не передаёт НДС, налог округляется по каждому чеку отдельно; сумма строк может отличаться от итога на несколько копеек.",
  "İade eksi yazılır. İptal edilen fişin tutarı yalnız İptal sütunundadır. Açık adisyon listede yoktur.": "Возвраты указаны со знаком минус. Сумма отменённого чека только в столбце отмен. Открытые счета не показаны.",
  "Mutfağa gönderilmeden silindi": "Удалено до отправки на кухню",
  "Gönderildikten sonra silindi": "Удалено после отправки",
  "Masa (salon)": "Стол (зал)",
  "Fişsiz taslak": "Черновик без чека",
};
export default sozluk;
