// Sunucu sözlüğü: satın alma (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "{sayi} kalem tedarikçiyle anlaşılan fiyattan pahalı. Farkları gördüğünüzü onaylayın.": "{sayi} items cost more than the price agreed with the supplier. Confirm that you have seen the differences.",
  "E-posta gönderimi bu kurulumda kapalı; sipariş gönderilmedi. Sipariş metnini kopyalayıp kendiniz gönderebilir, sonra \"gönderildi\" olarak işaretleyebilirsiniz.": "Email sending is turned off in this installation; the order was not sent. You can copy the order text, send it yourself and then mark it as \"sent\".",
  "E-posta servisi gönderimi kabul etmedi; sipariş gönderilmedi. Alıcı adresini kontrol edip yeniden deneyin.": "The email service did not accept the message; the order was not sent. Check the recipient address and try again.",
  "E-posta servisine ulaşılamadı; sipariş gönderilmedi. Biraz sonra yeniden deneyin.": "The email service could not be reached; the order was not sent. Try again in a moment.",
  "E-posta servisi sonucu bildirmedi; posta gitmiş olabilir. Tedarikçiye sorun ya da yeniden göndermeyi onaylayın.": "The email service did not report a result; the email may have been sent. Ask the supplier or confirm sending it again.",
  "Sipariş belgesi hazırlanamadı; sipariş gönderilmedi. Yeniden deneyin.": "The order document could not be prepared; the order was not sent. Try again.",
  "Bu siparişin e-postası şu anda gönderiliyor; sonucu bekleyin.": "This order's email is being sent right now; wait for the result.",
  "Yalnız onaylı ve kapanmamış sipariş tedarikçiye gönderilebilir.": "Only an approved order that is not closed can be sent to the supplier.",
  "Tedarikçinin e-posta adresi yok; adres yazın ya da cari kartına ekleyin.": "The supplier has no email address; enter one or add it to the account card.",
  "{ad} arşivde; fiyat girilemez.": "{ad} is archived; no price can be entered.",
  "{ad} birden çok satırda; ürün başına tek fiyat girin.": "{ad} appears on more than one line; enter one price per product.",
  "{ad} için bu tedarikçide {gun} günü başlayan bir fiyat zaten var; onu düzeltin ya da başka gün seçin.": "This supplier already has a price for {ad} starting on {gun}; edit it or choose another day.",
  "Tedarikçi fiyatı bulunamadı.": "Supplier price not found.",
  "Birimi değiştirirken yeni birimin fiyatını da yazın.": "When changing the unit, also enter the price for the new unit.",
  "Fiyatın son günü ilk gününden önce olamaz.": "The last day of the price cannot be before its first day.",
  "Fiyat kuruş olarak en çok dört ondalık basamaklı bir sayı olmalı.": "The price must be a number in kuruş with at most four decimal places.",
  "Yıllık alış": "Yearly purchases",
  "Azami seviye ({miktar} {birim}) bu tüketimle {gun} gün yeter; miktarı ve seviyeyi gözden geçirin.": "At this rate the maximum level ({miktar} {birim}) lasts {gun} days; review the quantity and the level.",
  "{tedarikci} takvime göre {gun} günü getirmeli; son teslimlerde genelde {n} gün geciktiği için {beklenen} beklenir.": "{tedarikci} should deliver on {gun} by its schedule; recent deliveries were usually {n} days late, so {beklenen} is expected.",
  "Teslim takvimi girilmemiş; {tedarikci} son siparişleri genelde {n} gün sonra getirdi, {beklenen} beklenir.": "No delivery schedule is set; {tedarikci} usually delivered recent orders after {n} days, so {beklenen} is expected.",
};

export default sozluk;
