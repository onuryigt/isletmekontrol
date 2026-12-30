# QR menüde fiyatın döviz karşılığı

Misafir QR menüde "Döviz karşılığı" listesinden bir döviz seçer; ürün fiyatının ve sepet toplamının yanında yaklaşık karşılığı görünür. Yalnız gösterimdir: sipariş, ödeme, fiş ve rapor işletmenin para biriminde kalır, siparişle döviz bilgisi gönderilmez.

- **Ayar:** `foreignPrices` (QR menü içeriği, kapalı gelir). Menü taslağında değişir, yayımlanınca geçer. Gönderilmezse kayıtlı değer kalır. Panel bayrağı: `GET /pos/delivery/:branchId` yanıtında `acceptsForeignPrices: true`.
- **Kur:** panelde girilen kasa kurları (`docs/sozlesme/dovizle-odeme.md`). `GET /pos/qr` yanıtında `currencies: [{ code, rate }]`; `rate` bir dövizin işletme birimindeki karşılığıdır. Ayar kapalıysa, fiyatlar gizliyse ya da açık kur yoksa alan hiç gelmez. Kiosk ve üye uygulaması bu alanı almaz.
- **Hesap:** tutar / kur, dövizin yüzde birine yuvarlanır. Ekranda "≈" ile ve "yaklaşıktır" açıklamasıyla yazar.
- Seçim cihazda saklanmaz; sayfa yenilenince liste "Gösterme" ile açılır.
- Seçenek farkları, promosyon tutarı, öneri ve afiş kartları yalnız işletmenin birimindedir.
