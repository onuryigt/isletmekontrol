// Sunucu sözlüğü: satın alma (es). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "{sayi} kalem tedarikçiyle anlaşılan fiyattan pahalı. Farkları gördüğünüzü onaylayın.": "{sayi} artículos cuestan más que el precio acordado con el proveedor. Confirme que ha visto las diferencias.",
  "E-posta gönderimi bu kurulumda kapalı; sipariş gönderilmedi. Sipariş metnini kopyalayıp kendiniz gönderebilir, sonra \"gönderildi\" olarak işaretleyebilirsiniz.": "El envío de correo está desactivado en esta instalación; el pedido no se envió. Puede copiar el texto del pedido, enviarlo usted mismo y después marcarlo como «enviado».",
  "E-posta servisi gönderimi kabul etmedi; sipariş gönderilmedi. Alıcı adresini kontrol edip yeniden deneyin.": "El servicio de correo no aceptó el mensaje; el pedido no se envió. Compruebe la dirección del destinatario e inténtelo de nuevo.",
  "E-posta servisine ulaşılamadı; sipariş gönderilmedi. Biraz sonra yeniden deneyin.": "No se pudo contactar con el servicio de correo; el pedido no se envió. Inténtelo de nuevo en un momento.",
  "E-posta servisi sonucu bildirmedi; posta gitmiş olabilir. Tedarikçiye sorun ya da yeniden göndermeyi onaylayın.": "El servicio de correo no comunicó el resultado; es posible que el correo se haya enviado. Pregunte al proveedor o confirme el reenvío.",
  "Sipariş belgesi hazırlanamadı; sipariş gönderilmedi. Yeniden deneyin.": "No se pudo preparar el documento del pedido; el pedido no se envió. Inténtelo de nuevo.",
  "Bu siparişin e-postası şu anda gönderiliyor; sonucu bekleyin.": "El correo de este pedido se está enviando ahora; espere el resultado.",
  "Yalnız onaylı ve kapanmamış sipariş tedarikçiye gönderilebilir.": "Solo se puede enviar al proveedor un pedido aprobado y no cerrado.",
  "Tedarikçinin e-posta adresi yok; adres yazın ya da cari kartına ekleyin.": "El proveedor no tiene dirección de correo; escriba una o añádala a la ficha de la cuenta.",
  "{ad} arşivde; fiyat girilemez.": "{ad} está archivado; no se puede introducir un precio.",
  "{ad} birden çok satırda; ürün başına tek fiyat girin.": "{ad} aparece en más de una línea; introduzca un solo precio por producto.",
  "{ad} için bu tedarikçide {gun} günü başlayan bir fiyat zaten var; onu düzeltin ya da başka gün seçin.": "Este proveedor ya tiene un precio para {ad} que empieza el {gun}; modifíquelo o elija otro día.",
  "Tedarikçi fiyatı bulunamadı.": "No se encontró el precio del proveedor.",
  "Birimi değiştirirken yeni birimin fiyatını da yazın.": "Al cambiar la unidad, escriba también el precio de la nueva unidad.",
  "Fiyatın son günü ilk gününden önce olamaz.": "El último día del precio no puede ser anterior al primero.",
  "Fiyat kuruş olarak en çok dört ondalık basamaklı bir sayı olmalı.": "El precio debe ser un número en kuruş con un máximo de cuatro decimales.",
  "Yıllık alış": "Compras anuales",
  "Azami seviye ({miktar} {birim}) bu tüketimle {gun} gün yeter; miktarı ve seviyeyi gözden geçirin.": "A este ritmo, el nivel máximo ({miktar} {birim}) alcanza para {gun} días; revise la cantidad y el nivel.",
  "{tedarikci} takvime göre {gun} günü getirmeli; son teslimlerde genelde {n} gün geciktiği için {beklenen} beklenir.": "{tedarikci} debería entregar el {gun} según su calendario; las últimas entregas llegaron normalmente {n} días tarde, así que se espera el {beklenen}.",
  "Teslim takvimi girilmemiş; {tedarikci} son siparişleri genelde {n} gün sonra getirdi, {beklenen} beklenir.": "No hay calendario de entregas; {tedarikci} entregó los últimos pedidos normalmente a los {n} días, así que se espera el {beklenen}.",
};

export default sozluk;
