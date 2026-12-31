# QR menüde "Hesabım"

Masadaki misafir, menüdeki "Hesabım" düğmesiyle masanın açık adisyonunu görür, kişi sayısına böler ve hesabı nasıl ödeyeceğini söyleyerek ister.

- **Ayar:** `showBill` (QR menünün işletim anahtarı, kapalı gelir, kaydedince hemen geçer). Panel bayrağı: `GET /pos/delivery/:branchId` yanıtında `acceptsGuestBill: true`. Misafire `style.showBill` olarak gider.
- **`POST /pos/qr/bill`** (`x-menu-token`): `{ session, ticketToken, latitude?, longitude? }` → `{ ticketNumber, currency, lines: [{ name, quantity, unit, total, due }], discountTotal, treatTotal, serviceCharge, total, paidTotal, remaining }`. Tutarlar hesap fişindekiyle aynıdır (kuruş). Kişi adı, personel adı ve not dönmez.
- **Kimin hesabı:** `ticketToken` hangi adisyonunsa o döner; masada başka adisyonlar da açık olabilir. Belgenin süresi geçmiş olabilir (sayfa yemek boyunca açık kalır). Masaya sonradan oturanın hesabı eski sayfada görünmez (403). Karekodu yeniden okutan masanın o anki hesabını görür; uzaktan açılmasın isteniyorsa `gps` da açılır.
- **Birden çok hesap:** masada birden çok açık adisyon varken yeni açılan sayfa hangisinin misafiri olduğunu bilemez. Menü yanıtında `style.billShared: true` gelir; sayfa hesap istemez, yalnız garsondan hesap istetir.
- **Kapanan hesap:** belgenin adisyonu bu masada son 12 saatte ödenip kapandıysa `{ settled: true }` döner; ürün ve tutar dönmez.
- **`POST /pos/qr/call`** ek alanları, yalnız `kind: 'BILL'` için: `payBy` (`CASH` | `CARD`), `people` (2–50). Açık hesap çağrısı varken yeni seçim onu günceller, ayrıntısız istek silmez. Önceki misafirden yanıtlanmadan kalan çağrı yeni adisyonda istenirse süresi ve seçimi baştan başlar, zil yeniden çalar.
- **Kasa:** `GET /pos/terminal/delivery/inbox` çağrılarında `payBy` ve `people` (yoksa null). Çağrıyı yapan misafirin adisyonu kapandıysa null döner. Çağrı "Hesap (kart, 3 kişi)" diye yazar.
- **Kişi başı** tutar yalnız ekranda hesaplanır ve kuruşa yukarı yuvarlanır; adisyonu bölmez, ödeme almaz.
- **Kendi payım:** misafir yediklerini seçer, payını görür. `lines[].due` satırın ödenecek tutarıdır (indirim, kampanya ve ikram düşülmüş; varsa servis ücreti orantılı eklenmiş); satırların toplamı `total` eder. Ortak ürün, misafirin seçtiği paylaşan sayısına bölünür (masadaki kişi sayısından ayrıdır), pay yukarı yuvarlanır ve kalan tutarı geçmez. Yalnız ekranda hesaplanır: adisyonu bölmez, ödeme almaz, kasaya gitmez. `due` yoksa düğme çıkmaz.
