// Sunucu sözlüğü: dis-olay (es). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Adres https:// ile başlayan, herkese açık bir alan adı olmalı. IP adresi, iç ağ adı, kullanıcı adı ve 443 ile 8443 dışında bağlantı noktası kabul edilmez.": "La dirección debe empezar por https:// y usar un nombre de dominio público. No se aceptan direcciones IP, nombres de red interna, nombres de usuario ni puertos distintos de 443 y 8443.",
  "Alıcı üç gündür yanıt vermiyor. Adresi düzeltip yeniden açtığınızda bekleyen bildirimler gönderilir.": "El destinatario no responde desde hace tres días. Las notificaciones pendientes se enviarán cuando corrija la dirección y la vuelva a activar.",
  "Bildirim adresi bulunamadı.": "No se encontró la dirección de notificación.",
  "Bildirim adresi durdurulmuş; önce yeniden açın.": "La dirección de notificación está detenida; vuelva a activarla primero.",
  "Bu anahtar zaten yenilenmiş.": "Esta clave ya se ha renovado.",
  "Bu gönderim yeniden sıraya alınamaz.": "Este envío no se puede volver a poner en cola.",
  "Dış sisteme bildirim durduruldu: {ad}": "Se detuvieron las notificaciones al sistema externo: {ad}",
  "En çok {sayi} bildirim adresi eklenebilir.": "Puede añadir como máximo {sayi} direcciones de notificación.",
  "Eski anahtar en çok 30 gün daha açık kalabilir.": "La clave antigua puede seguir abierta 30 días más como máximo.",
  "Gönderim bulunamadı.": "No se encontró el envío.",
  "POS okuma anahtarında veri grubu seçilmez.": "No se pueden elegir grupos de datos para una clave de lectura POS.",
  "Yalnız çalışan anahtar yenilenir.": "Solo se puede renovar una clave activa.",
};

export default sozluk;
