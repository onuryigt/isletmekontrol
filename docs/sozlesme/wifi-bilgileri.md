# Wi-Fi bilgileri

Şubenin Wi-Fi ağları ayrı izindedir: `POS_WIFI`. Göç, izni bugün satış ekranını yönetenlere (`POS_MANAGE`) aynı kapsamla yazar; işletme sonradan yalnız bu izni verebilir ya da kaldırabilir.

- `GET /pos/branch-info/:branchId/wifi` → `{ branchId, branchName, limit, shown, version, wifi: [{ ssid, password, label, qr }] }`. `qr` telefonun ağa bağlanmayı önerdiği karekodun SVG veri adresidir.
- `PUT /pos/branch-info/:branchId/wifi` `{ version, wifi: [{ ssid, password?, label? }] }`: listenin tamamını yazar, güncel hâlini döner. `version` okunan listeninki değilse `409 POS_WIFI_CHANGED`, hiçbir şey yazılmaz.
- `GET /pos/branch-info/:branchId` içindeki `wifi`, kişide `POS_WIFI` yoksa boş gelir; `PUT` içinde `wifi` göndermek de bu izni ister. Fiş alt metni ve QR bağlantısı `POS_MANAGE` ile kalır.
- `POS_WIFI` olmayan yönetici fiş ön izlemesinde (`receipt-templates/preview` ve `test`) ve yazdırma kuyruğundaki işin metninde (`print-jobs/:id`) şifre yerine `••••••••` görür; o işte `document` `null` gelir. Kasadan misafire basılan fiş ve müşteri ekranı değişmez.
- Şubede en çok 30 ağ (`limit`); fişe ve müşteri ekranına listenin ilk 5'i (`shown`) yazılır, QR menüde hepsi görünür; aynı ad iki kez yazılamaz. İşlem geçmişine yalnız ağ adları yazılır.

Ekran: `/panel/satis-ekrani/wifi`. Açık kaldıkça dakikada bir ve pencereye dönünce izni yeniden sorar; istek reddedilince ağlar ve açık pencereler kapanır.
