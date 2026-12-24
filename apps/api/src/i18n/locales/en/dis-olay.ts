// Sunucu sözlüğü: dis-olay (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Adres https:// ile başlayan, herkese açık bir alan adı olmalı. IP adresi, iç ağ adı, kullanıcı adı ve 443 ile 8443 dışında bağlantı noktası kabul edilmez.": "The address must start with https:// and use a public domain name. IP addresses, internal network names, user names and ports other than 443 and 8443 are not accepted.",
  "Alıcı üç gündür yanıt vermiyor. Adresi düzeltip yeniden açtığınızda bekleyen bildirimler gönderilir.": "The receiver has not responded for three days. Pending notifications will be sent once you correct the address and turn it back on.",
  "Bildirim adresi bulunamadı.": "Notification address not found.",
  "Bildirim adresi durdurulmuş; önce yeniden açın.": "The notification address is stopped; turn it back on first.",
  "Bu anahtar zaten yenilenmiş.": "This key has already been renewed.",
  "Bu gönderim yeniden sıraya alınamaz.": "This delivery cannot be queued again.",
  "Dış sisteme bildirim durduruldu: {ad}": "Notifications to the external system were stopped: {ad}",
  "En çok {sayi} bildirim adresi eklenebilir.": "You can add at most {sayi} notification addresses.",
  "Eski anahtar en çok 30 gün daha açık kalabilir.": "The old key can stay open for at most 30 more days.",
  "Gönderim bulunamadı.": "Delivery not found.",
  "POS okuma anahtarında veri grubu seçilmez.": "Data groups cannot be selected for a POS read key.",
  "Yalnız çalışan anahtar yenilenir.": "Only a working key can be renewed.",
};

export default sozluk;
