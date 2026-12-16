# POS RC5 • Kapsam ve sonraki aşamalar

## Test sürümü

Öncelik, masada ve paket serviste aynı kasayla çalışmak. Koyu temada ana işlem rengi neon mint (#00F5B8), açık temada okunabilirlik için koyu yeşil. Paket servisin sipariş kuyruğu, telefon siparişi, adres defteri, platform ayarları ve kurye ekranları ortak renk değişkenlerini kullanır. Kasa üst çubuğundaki paket sayacı, sipariş zili etkin olduğunda gelen açık sipariş kimliklerinden QR istekleri çıkarılarak hesaplanır.

Kontrol edilecek akışlar

- Masa seçimi, ürün ekleme, mutfağa gönderme, çevrimdışı kayıt ve yeniden eşitleme.
- Nakit, kart, bölünmüş ödeme, tek kalem iade ve gün sonu mutabakatı.
- Telefon siparişi, müşteri ve adres seçimi, ürün fiyatı, zaman, ödeme türü, hazırlama süresi ve onay.
- Açık ve koyu görünüm arasında geçiş, kurye ekranı, masalara dönüş ve mobil taşma kontrolü.
- Test ekranları örnek veriyle çalışır. Gerçek banka, mali cihaz, sipariş platformu, arayan numara donanımı veya fiziksel yazıcı doğrulaması kapsam dışındadır.

## Web kabulünden sonra

1. Android POS ve tablet için yatay dokunmatik kullanım, çevrimdışı çalışma, kiosk, termal yazıcı ve cihaz uyumluluğu.
2. iOS ve Android telefon için garson, kurye ve yönetici akışları. Rol bazlı bildirimler ve bağlantı kesintisinde güvenli eşitleme.
3. Android Caller ID istemcisi için işletme hattı, açık izinler, işletim sistemi ve mağaza kısıtları. Numarayı yetkili şubede müşteri kaydıyla eşleştirme, veri minimizasyonu ve KVKK değerlendirmesi.
4. Windows uygulaması ve CIDShow benzeri fiziksel Caller ID cihazları için üretici protokolü ve desteklenen sürücülerin araştırılması. Cihaz bazında çağrı tekrarı, hat ayrımı, bağlantı kesintisi ve yerel istemci eşleme testleri.

Uygulama geliştirmeden önce hedef cihazlar ve işletim sistemi sürümleriyle gerçek donanım denemesi yapılacak. Bu maddeler planlama aşamasında.
