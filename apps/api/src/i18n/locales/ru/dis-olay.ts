// Sunucu sözlüğü: dis-olay (ru). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Adres https:// ile başlayan, herkese açık bir alan adı olmalı. IP adresi, iç ağ adı, kullanıcı adı ve 443 ile 8443 dışında bağlantı noktası kabul edilmez.": "Адрес должен начинаться с https:// и использовать общедоступное доменное имя. IP-адреса, имена внутренней сети, имена пользователей и порты, кроме 443 и 8443, не принимаются.",
  "Alıcı üç gündür yanıt vermiyor. Adresi düzeltip yeniden açtığınızda bekleyen bildirimler gönderilir.": "Получатель не отвечает уже три дня. Ожидающие уведомления будут отправлены, когда вы исправите адрес и снова включите его.",
  "Bildirim adresi bulunamadı.": "Адрес уведомлений не найден.",
  "Bildirim adresi durdurulmuş; önce yeniden açın.": "Адрес уведомлений остановлен; сначала включите его снова.",
  "Bu anahtar zaten yenilenmiş.": "Этот ключ уже обновлён.",
  "Bu gönderim yeniden sıraya alınamaz.": "Эту отправку нельзя снова поставить в очередь.",
  "Dış sisteme bildirim durduruldu: {ad}": "Уведомления во внешнюю систему остановлены: {ad}",
  "En çok {sayi} bildirim adresi eklenebilir.": "Можно добавить не более {sayi} адресов уведомлений.",
  "Eski anahtar en çok 30 gün daha açık kalabilir.": "Старый ключ может оставаться открытым не более 30 дней.",
  "Gönderim bulunamadı.": "Отправка не найдена.",
  "POS okuma anahtarında veri grubu seçilmez.": "Для ключа чтения POS группы данных не выбираются.",
  "Yalnız çalışan anahtar yenilenir.": "Обновить можно только действующий ключ.",
};

export default sozluk;
