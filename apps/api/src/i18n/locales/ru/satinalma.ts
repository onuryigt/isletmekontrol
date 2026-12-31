// Sunucu sözlüğü: satın alma (ru). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "{sayi} kalem tedarikçiyle anlaşılan fiyattan pahalı. Farkları gördüğünüzü onaylayın.": "Позиций дороже согласованной с поставщиком цены: {sayi}. Подтвердите, что вы видели расхождения.",
  "E-posta gönderimi bu kurulumda kapalı; sipariş gönderilmedi. Sipariş metnini kopyalayıp kendiniz gönderebilir, sonra \"gönderildi\" olarak işaretleyebilirsiniz.": "Отправка писем в этой установке отключена; заказ не отправлен. Вы можете скопировать текст заказа, отправить его самостоятельно и затем отметить заказ как «отправлен».",
  "E-posta servisi gönderimi kabul etmedi; sipariş gönderilmedi. Alıcı adresini kontrol edip yeniden deneyin.": "Почтовая служба не приняла письмо; заказ не отправлен. Проверьте адрес получателя и повторите попытку.",
  "E-posta servisine ulaşılamadı; sipariş gönderilmedi. Biraz sonra yeniden deneyin.": "Почтовая служба недоступна; заказ не отправлен. Повторите попытку чуть позже.",
  "E-posta servisi sonucu bildirmedi; posta gitmiş olabilir. Tedarikçiye sorun ya da yeniden göndermeyi onaylayın.": "Почтовая служба не сообщила результат; письмо могло быть отправлено. Уточните у поставщика или подтвердите повторную отправку.",
  "Sipariş belgesi hazırlanamadı; sipariş gönderilmedi. Yeniden deneyin.": "Не удалось подготовить документ заказа; заказ не отправлен. Повторите попытку.",
  "Bu siparişin e-postası şu anda gönderiliyor; sonucu bekleyin.": "Письмо по этому заказу сейчас отправляется; дождитесь результата.",
  "Yalnız onaylı ve kapanmamış sipariş tedarikçiye gönderilebilir.": "Поставщику можно отправить только утверждённый и незакрытый заказ.",
  "Tedarikçinin e-posta adresi yok; adres yazın ya da cari kartına ekleyin.": "У поставщика нет адреса электронной почты; введите адрес или добавьте его в карточку контрагента.",
  "{ad} arşivde; fiyat girilemez.": "{ad} в архиве; цену ввести нельзя.",
  "{ad} birden çok satırda; ürün başına tek fiyat girin.": "{ad} указан в нескольких строках; введите одну цену на товар.",
  "{ad} için bu tedarikçide {gun} günü başlayan bir fiyat zaten var; onu düzeltin ya da başka gün seçin.": "У этого поставщика уже есть цена на {ad}, действующая с {gun}; измените её или выберите другой день.",
  "Tedarikçi fiyatı bulunamadı.": "Цена поставщика не найдена.",
  "Birimi değiştirirken yeni birimin fiyatını da yazın.": "При смене единицы укажите и цену за новую единицу.",
  "Fiyatın son günü ilk gününden önce olamaz.": "Последний день действия цены не может быть раньше первого.",
  "Fiyat kuruş olarak en çok dört ondalık basamaklı bir sayı olmalı.": "Цена должна быть числом в курушах не более чем с четырьмя знаками после запятой.",
  "Yıllık alış": "Закупки за год",
  "Azami seviye ({miktar} {birim}) bu tüketimle {gun} gün yeter; miktarı ve seviyeyi gözden geçirin.": "При таком расходе максимального уровня ({miktar} {birim}) хватит на {gun} дн.; проверьте количество и уровень.",
  "{tedarikci} takvime göre {gun} günü getirmeli; son teslimlerde genelde {n} gün geciktiği için {beklenen} beklenir.": "{tedarikci} по графику должен привезти {gun}; последние поставки обычно опаздывали на {n} дн., поэтому ожидается {beklenen}.",
  "Teslim takvimi girilmemiş; {tedarikci} son siparişleri genelde {n} gün sonra getirdi, {beklenen} beklenir.": "График поставок не задан; {tedarikci} обычно привозил последние заказы через {n} дн., ожидается {beklenen}.",
};

export default sozluk;
