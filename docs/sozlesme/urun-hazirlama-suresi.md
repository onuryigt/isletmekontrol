# Ürüne özel hazırlanma süresi: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni ayar yok: üründe bugün misafir menüsü için girilen "Hazırlama süresi (dakika)" (`prepMinutes`) artık mutfakta da hedef süredir. Süresi olmayan ürün istasyonun süresini kullanır; bugünkü davranış değişmez.

- `GET /pos/kds/state`: siparişteki her kalemde `targetMinutes`, `warnMinutes` ve `urgency` (`OK`, `WARN`, `LATE`; hazırlanmayan kalemde `null`) gelir. Uyarı süresi, istasyonun uyarı/hedef oranıyla hesaplanır: istasyon 12/8 dk, ürün 6 dk ise uyarı 4 dk.
- Siparişin `urgency` alanı en acil kalemindir. Ekran kart rengini istasyon süresinden kendisi hesaplıyorsa bu alana geçmelidir; dakika ilerledikçe rengi kalemin `sentAt`, `warnMinutes` ve `targetMinutes` değerleriyle yeniler.
- `GET /pos/kitchen/report`: gecikme ürünün kendi süresiyle sayılır; `products[].targetMinutes` ürünün süresidir, yoksa `null`.
- Ürün formundaki alanın açıklaması "Misafir menüsünde ve mutfak ekranında kullanılır" olmalıdır.
