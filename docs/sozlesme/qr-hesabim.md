# QR menüde "Hesabım"

Masadaki misafir, menüdeki "Hesabım" düğmesiyle masanın açık adisyonunu görür, kişi sayısına böler ve hesabı nasıl ödeyeceğini söyleyerek ister.

- **Ayar:** `showBill` (QR menünün işletim anahtarı, kapalı gelir, kaydedince hemen geçer). Panel bayrağı: `GET /pos/delivery/:branchId` yanıtında `acceptsGuestBill: true`. Misafire `style.showBill` olarak gider.
- **`POST /pos/qr/bill`** (`x-menu-token`): `{ session, ticketToken, latitude?, longitude? }` → `{ ticketNumber, currency, lines: [{ name, quantity, unit, total }], discountTotal, treatTotal, serviceCharge, total, paidTotal, remaining }`. Tutarlar hesap fişindekiyle aynıdır (kuruş). Kişi adı, personel adı ve not dönmez.
- **Kimin hesabı:** `ticketToken` masanın o anki adisyonuna ait olmalıdır; süresi geçmiş olabilir (sayfa yemek boyunca açık kalır). Masaya sonradan oturanın hesabı eski sayfada görünmez (403). Karekodu yeniden okutan herkes masanın o anki hesabını görür; uzaktan açılmasın isteniyorsa `gps` da açılır.
- **`POST /pos/qr/call`** ek alanları, yalnız `kind: 'BILL'` için: `payBy` (`CASH` | `CARD`), `people` (2–50). Açık hesap çağrısı varken yeni seçim onu günceller, ayrıntısız istek silmez.
- **Kasa:** `GET /pos/terminal/delivery/inbox` çağrılarında `payBy` ve `people` (yoksa null). Çağrı "Hesap (kart, 3 kişi)" diye yazar.
- **Kişi başı** tutar yalnız ekranda hesaplanır ve kuruşa yukarı yuvarlanır; adisyonu bölmez, ödeme almaz.
