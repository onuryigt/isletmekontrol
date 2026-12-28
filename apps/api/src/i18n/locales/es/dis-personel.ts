// Sunucu sözlüğü: dis-personel (es). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Personel yazan anahtarı yalnız kişileri ve satış ekranını yönetebilen biri açabilir.": "Solo quien puede gestionar personas y el punto de venta puede crear una clave que escribe personal.",
  "Personel yazma izni yalnız \"okuma ve yazma\" anahtarına verilir.": "El permiso para escribir personal solo se da a una clave de \"lectura y escritura\".",
  "Aynı externalId bir istekte bir kez gönderilir.": "Cada externalId se envía una sola vez por solicitud.",
  "Anahtarı açan kişinin personel yönetme yetkisi kalmamış. Yetkisi olan biri anahtarı yenilemeli.": "La persona que creó esta clave ya no puede gestionar personal. Alguien con permiso debe renovar la clave.",
  "Yeni kişide fullName, roleId ve branchIds gerekir.": "Una persona nueva necesita fullName, roleId y branchIds.",
  "Kişinin şubelerinden biri bu anahtarın kapsamı dışında.": "Una de las sucursales de esta persona está fuera del alcance de esta clave.",
  "Panele giren kişi dışarıdan değiştirilmez; panelden düzenleyin.": "Una persona que entra al panel no se puede cambiar desde fuera; edítela en el panel.",
  "Bu kod ya da bu kişi daha önce başka bir kayıtla eşleştirilmiş.": "Este código o esta persona ya está vinculado a otro registro.",
  "Kasa personeli dış programın koduna bağlandı": "Personal de caja vinculado al código del programa externo",
  "Kasa açılışı": "Apertura de caja",
  "Kasaya giriş": "Entrada de efectivo",
  "Kasadan çıkış": "Salida de efectivo",
  "Kasadan teslim": "Entrega de efectivo",
  "Gider": "Gasto",
  "Gider düzeltmesi": "Corrección de gasto",
  "Gider silindi": "Gasto eliminado",
  "Kasa devri": "Traspaso de caja",
  "Kurye nakdi bu kasaya alındı": "Efectivo del repartidor pasado a esta caja",
  "Ara sayım": "Recuento intermedio",
  "Ara rapor": "Informe intermedio",
  "Gün sonu": "Cierre del día",
  "Gün yeniden açıldı": "Día reabierto",
  "Eşleşmeyen satış açıklandı": "Venta sin conciliar explicada",
};

export default sozluk;
