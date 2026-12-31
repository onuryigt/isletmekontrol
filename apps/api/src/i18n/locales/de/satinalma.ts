// Sunucu sözlüğü: satın alma (de). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "{sayi} kalem tedarikçiyle anlaşılan fiyattan pahalı. Farkları gördüğünüzü onaylayın.": "{sayi} Positionen sind teurer als der mit dem Lieferanten vereinbarte Preis. Bestätigen Sie, dass Sie die Abweichungen gesehen haben.",
  "E-posta gönderimi bu kurulumda kapalı; sipariş gönderilmedi. Sipariş metnini kopyalayıp kendiniz gönderebilir, sonra \"gönderildi\" olarak işaretleyebilirsiniz.": "Der E-Mail-Versand ist in dieser Installation ausgeschaltet; die Bestellung wurde nicht gesendet. Sie können den Bestelltext kopieren, selbst senden und die Bestellung danach als „versendet“ markieren.",
  "E-posta servisi gönderimi kabul etmedi; sipariş gönderilmedi. Alıcı adresini kontrol edip yeniden deneyin.": "Der E-Mail-Dienst hat die Nachricht nicht angenommen; die Bestellung wurde nicht gesendet. Prüfen Sie die Empfängeradresse und versuchen Sie es erneut.",
  "E-posta servisine ulaşılamadı; sipariş gönderilmedi. Biraz sonra yeniden deneyin.": "Der E-Mail-Dienst war nicht erreichbar; die Bestellung wurde nicht gesendet. Versuchen Sie es gleich noch einmal.",
  "E-posta servisi sonucu bildirmedi; posta gitmiş olabilir. Tedarikçiye sorun ya da yeniden göndermeyi onaylayın.": "Der E-Mail-Dienst hat kein Ergebnis gemeldet; die E-Mail wurde möglicherweise gesendet. Fragen Sie den Lieferanten oder bestätigen Sie den erneuten Versand.",
  "Sipariş belgesi hazırlanamadı; sipariş gönderilmedi. Yeniden deneyin.": "Das Bestelldokument konnte nicht erstellt werden; die Bestellung wurde nicht gesendet. Versuchen Sie es erneut.",
  "Bu siparişin e-postası şu anda gönderiliyor; sonucu bekleyin.": "Die E-Mail zu dieser Bestellung wird gerade gesendet; warten Sie das Ergebnis ab.",
  "Yalnız onaylı ve kapanmamış sipariş tedarikçiye gönderilebilir.": "Nur eine freigegebene und nicht geschlossene Bestellung kann an den Lieferanten gesendet werden.",
  "Tedarikçinin e-posta adresi yok; adres yazın ya da cari kartına ekleyin.": "Der Lieferant hat keine E-Mail-Adresse; geben Sie eine ein oder ergänzen Sie sie in der Kontokarte.",
  "{ad} arşivde; fiyat girilemez.": "{ad} ist archiviert; es kann kein Preis eingegeben werden.",
  "{ad} birden çok satırda; ürün başına tek fiyat girin.": "{ad} kommt in mehreren Zeilen vor; geben Sie pro Produkt nur einen Preis ein.",
  "{ad} için bu tedarikçide {gun} günü başlayan bir fiyat zaten var; onu düzeltin ya da başka gün seçin.": "Dieser Lieferant hat für {ad} bereits einen Preis ab {gun}; bearbeiten Sie ihn oder wählen Sie einen anderen Tag.",
  "Tedarikçi fiyatı bulunamadı.": "Lieferantenpreis nicht gefunden.",
  "Birimi değiştirirken yeni birimin fiyatını da yazın.": "Geben Sie beim Ändern der Einheit auch den Preis für die neue Einheit ein.",
  "Fiyatın son günü ilk gününden önce olamaz.": "Der letzte Tag des Preises darf nicht vor dem ersten Tag liegen.",
  "Fiyat kuruş olarak en çok dört ondalık basamaklı bir sayı olmalı.": "Der Preis muss eine Zahl in Kuruş mit höchstens vier Dezimalstellen sein.",
  "Yıllık alış": "Jahreseinkäufe",
  "Azami seviye ({miktar} {birim}) bu tüketimle {gun} gün yeter; miktarı ve seviyeyi gözden geçirin.": "Beim aktuellen Verbrauch reicht der Höchstbestand ({miktar} {birim}) {gun} Tage; prüfen Sie Menge und Höchstbestand.",
  "{tedarikci} takvime göre {gun} günü getirmeli; son teslimlerde genelde {n} gün geciktiği için {beklenen} beklenir.": "{tedarikci} sollte laut Plan am {gun} liefern; die letzten Lieferungen kamen meist {n} Tage zu spät, erwartet wird der {beklenen}.",
  "Teslim takvimi girilmemiş; {tedarikci} son siparişleri genelde {n} gün sonra getirdi, {beklenen} beklenir.": "Kein Lieferplan hinterlegt; {tedarikci} lieferte die letzten Bestellungen meist nach {n} Tagen, erwartet wird der {beklenen}.",
};

export default sozluk;
