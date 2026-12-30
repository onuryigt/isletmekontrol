const sozluk: Record<string, string> = {
  "Fiş dökümü": "Receipt breakdown",
  "Her fiş bir satırda: KDV oranı başına matrah ve vergi, ödeme tipi başına tutar. Muhasebeciye gönderilecek döküm; toplamı gün defteriyle aynıdır.": "One row per receipt: net amount and tax for each VAT rate, amount for each payment type. Made to send to your accountant; the total matches the daily ledger.",
  "KDV göndermeyen kasada vergi her fişte ayrı yuvarlanır; satırların toplamı alttaki toplamdan kuruş kadar ayrılabilir.": "If the till does not send VAT, tax is rounded on each receipt separately, so the rows may differ from the total by a few cents.",
  "İade eksi yazılır. İptal edilen fişin tutarı yalnız İptal sütunundadır. Açık adisyon listede yoktur.": "Refunds are shown as negative. A cancelled receipt’s amount appears only in the Cancelled column. Open checks are not listed.",
  "Mutfağa gönderilmeden silindi": "Deleted before being sent to the kitchen",
  "Gönderildikten sonra silindi": "Deleted after being sent",
  "Masa (salon)": "Table (dining room)",
  "Fişsiz taslak": "Draft without receipt",
};
export default sozluk;
