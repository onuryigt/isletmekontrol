// Sunucu sözlüğü: dis-olay (fr). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Adres https:// ile başlayan, herkese açık bir alan adı olmalı. IP adresi, iç ağ adı, kullanıcı adı ve 443 ile 8443 dışında bağlantı noktası kabul edilmez.": "L'adresse doit commencer par https:// et utiliser un nom de domaine public. Les adresses IP, les noms de réseau interne, les noms d'utilisateur et les ports autres que 443 et 8443 ne sont pas acceptés.",
  "Alıcı üç gündür yanıt vermiyor. Adresi düzeltip yeniden açtığınızda bekleyen bildirimler gönderilir.": "Le destinataire ne répond pas depuis trois jours. Les notifications en attente seront envoyées dès que vous aurez corrigé l'adresse et l'aurez réactivée.",
  "Bildirim adresi bulunamadı.": "Adresse de notification introuvable.",
  "Bildirim adresi durdurulmuş; önce yeniden açın.": "L'adresse de notification est arrêtée ; réactivez-la d'abord.",
  "Bu anahtar zaten yenilenmiş.": "Cette clé a déjà été renouvelée.",
  "Bu gönderim yeniden sıraya alınamaz.": "Cet envoi ne peut pas être remis en file.",
  "Dış sisteme bildirim durduruldu: {ad}": "Les notifications vers le système externe ont été arrêtées : {ad}",
  "En çok {sayi} bildirim adresi eklenebilir.": "Vous pouvez ajouter au maximum {sayi} adresses de notification.",
  "Eski anahtar en çok 30 gün daha açık kalabilir.": "L'ancienne clé peut rester ouverte 30 jours de plus au maximum.",
  "Gönderim bulunamadı.": "Envoi introuvable.",
  "POS okuma anahtarında veri grubu seçilmez.": "Aucun groupe de données ne peut être choisi pour une clé de lecture POS.",
  "Yalnız çalışan anahtar yenilenir.": "Seule une clé active peut être renouvelée.",
};

export default sozluk;
