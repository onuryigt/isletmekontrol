# Sipariş takibinde hazır olma süresi

Misafir siparişinin durumunun altında "Yaklaşık 12 dakikaya hazır olur." yazısını görür: QR menü, kiosk, müşteri uygulaması ve fişteki takip karekodu.

- `POST /pos/qr/track`, `/pos/qr/kiosk/track`, `/pos/qr/receipt-status`, `/mobile-app/pickup/track` yanıtında `readyIn` (dakika, yukarı yuvarlanır).
- **Masa ve kiosk:** mutfağa giden, henüz hazır olmayan kalemlerin en geç biteni. Süre ürünün "Hazırlama süresi"dir (misafir menüsünde ayrıca yazıldıysa o); ürün mutfağa giderken yoğunluk açıksa eklenen dakika da sayılır, yoğunluk sonradan başlasa ya da bitse de süre değişmez.
- **Paket, gel-al, eve servis:** şubenin onay verirken seçtiği süre. İleri saate istenen siparişte gelmez.
- Alan gelmez: bir kalemin süresi girilmemişse, kalem bekletiliyorsa, süre geçtiyse, sipariş hazırsa ya da kapandıysa. Tahmin uydurulmaz.
- Yeni ayar yok. Eski sunucuda alan gelmez, yazı çıkmaz.
