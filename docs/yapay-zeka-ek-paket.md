# Yapay zekâ ek paketi

Hesap sahibi Abonelik bölümünden Yapay zekâ asistanı paketini seçebilir. Şube başına aylık liste fiyatı hesapta tanımlı tarifeden gelir. Yıllık indirimleri, dönem farkını ve KDV dahil tutarı ödeme öncesinde Abonelik ekranında kontrol edin.

- İlk başarılı satın almada veya mevcut aboneliğe ilk eklemede paket çalışmaya başlar. Deneme sırasında açılıp özellikle kapatılan modül kapalı kalır. Ayarlar › Ek paketler › Bağlantılar ve yapay zekâ bölümünden tekrar açabilirsiniz. Modülü kapatmak ücretli aboneliği iptal etmez.
- İşletme sorularına erişim için AI_USE, kullanım geçmişi ve kişi sınırları için ayrıca AI_MANAGE gerekir. Hesapta açık bir POS modülü ve POS_MANAGE yetkisi olan kullanıcı menü ve şube kurulumuna geçebilir. Kurulumda önce şubeyi seçin. Yapay zekâ ile işlem ayrıca sunucudaki sağlayıcı ve şube izinlerine bağlıdır.
- Hazır sorular kredi tüketmez. Kurulumda rehber, menü çıkarma ve fotoğraf düzenleme aynı hesap bakiyesini kullanır. Bekleyen işlemlere ayrılan kredi kullanılabilir bakiyeden düşülür. Tamamlanan işlemler Yapay zekâ › Kredi › Kullanım geçmişinde görünür. Rehber Asistan altında, menü ve görseller Belge okuma altında izlenir. Ayrıntı sütunu işlemleri ayırır.
- Şube başına fiyatlandırma, şube başına ayrı kredi bakiyesi anlamına gelmez. Aylık kredi hesap genelindedir.

İlk satış, ekleme ve kapalı tercih kontrolleri `apps/api/test/paid-modules.e2e-spec.ts` içinde sahte ödeme sağlayıcısıyla çalışır. Ekran ve yetki testleri `apps/web/src/pages/panel/ai/ai.test.tsx` dosyasındadır.
