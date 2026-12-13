# Derinlik: Satış kaynakları

Önce: kaynak kartı yalnız türünü, satış sayısını ve son dosyayı yazıyordu. Kaynağın veri alıp almadığını anlamak için tarihleri tek tek okumak gerekiyordu.

Sonra:
- **Kaynak sağlığı rozeti:** dosya kaynağında son yüklemenin yaşı (3 günden sonra uyarı, 6 günden sonra kritik), kasanın gönderdiği kaynakta en son kullanılan anahtar (24 saatten sonra uyarı, 72 saatten sonra kritik). Kurulum aşamasındaki kaynaklar "Anahtar bekleniyor", "İlk dosya bekleniyor", "İlk satış bekleniyor" olarak görünür.
- **Özet satırı:** kaynak sayısı, toplam satış ve verisi gecikmiş kaynak sayısı.
- **Son satış:** kasa bağlantısında en son ne zaman satış geldiği ("az önce", "5 saat önce", "dün").
- **Kurulum uyarıları:** anahtarı olmayan açık şubeler (satışları gelmez) ve 3 günden eski, hiç kullanılmamış anahtarlar.

Hesaplar `apps/web/src/pages/panel/salesSourceInsights.ts` içinde, testleri `salesSourcesDepth.test.tsx`.
