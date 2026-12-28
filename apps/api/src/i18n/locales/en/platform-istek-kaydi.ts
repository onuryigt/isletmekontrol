// Sunucu sözlüğü: platform-istek-kaydi (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bağlantı sınaması": "Connection test",
  "Siparişleri alma": "Fetching orders",
  "İptalleri alma": "Fetching cancellations",
  "Sipariş onayı": "Order acceptance",
  "Sipariş reddi": "Order rejection",
  "Sipariş durumu": "Order status",
  "Geçmiş sorgusu": "History query",
  "İade sorgusu": "Refund query",
  "Kurye çağrısı": "Courier call",
  "Platform bağlantı anahtarını kabul etmedi.": "The platform did not accept the connection key.",
  "Platform isteği {n} koduyla geri çevirdi.": "The platform turned the request down with code {n}.",
  "Platform zamanında yanıt vermedi.": "The platform did not respond in time.",
  "Platforma ulaşılamadı.": "The platform could not be reached.",
  "Platformun yanıtı okunamadı.": "The platform's response could not be read.",
  "Gelen sipariş kaydedilemedi.": "The incoming order could not be saved.",
  "İstek tamamlanamadı.": "The request could not be completed.",
};

export default sozluk;
