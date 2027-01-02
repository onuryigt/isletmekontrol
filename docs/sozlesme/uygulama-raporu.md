# Müşteri uygulaması raporu ve değerlendirmeler: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran (`?days=7|30|90`) aynen çalışır. Tutarlar kuruştur, günler `YYYY-AA-GG` ve iki uç dahildir.

Tüm uçlar `LOYALTY_MANAGE` yetkisini işletmenin tamamında ister (yoksa 403). Başka hesabın işletmesi 404'tür.

**Yetenek bayrakları:** `GET /mobile-admin/reports` yanıtındaki `customRange: true` serbest tarih, 12 ay, gruplama ve dosyayı; `GET /mobile-admin/ratings` yanıtındaki `paged: true` tarih, yıldız ve sayfa süzgecini bildirir. Rapor yanıtındaki `maxDays` (731) iki yıla kadar dönemi ve `group=year`ı bildirir; yoksa sınır 366 gündür ve yıl kırılımı yoktur. Bayrak yoksa sunucu eskidir: yalnız `businessId` ve `days` gönderin.

## 1. Rapor

`GET /mobile-admin/reports?businessId=…&from=2027-03-01&to=2027-03-31&group=week`

| Alan | Kural |
|---|---|
| `days` | 7, 30, 90 ya da 365. Bugün dahil son günler. Varsayılan 30. `from`/`to` varsa okunmaz |
| `from`, `to` | Serbest tarih, en çok `maxDays` (731) gün |
| `group` | `day`, `week`, `month`, `year`. Verilirse yanıta `groups` eklenir |

```json
{
  "customRange": true, "maxDays": 731, "days": 31, "fromDay": "2027-03-01", "toDay": "2027-03-31",
  "from": "2027-03-01T00:00:00.000Z", "to": "2027-04-01T00:00:00.000Z",
  "current": {
    "activeMembers": 120, "newUsers": 34, "installs": 12,
    "notificationsSent": 400, "notificationsOpened": 90, "openRate": 0.225, "storyViews": 800,
    "inAppOrders": 52, "cancelledOrders": 3, "inAppSales": 940000, "inAppRefunds": 20000,
    "openOrders": 2, "openOrderTotal": 30000, "inAppOrderTotal": 950000,
    "payments": 40, "paymentTotal": 700000, "paymentRefunds": 1, "paymentRefundTotal": 20000,
    "giftsRedeemed": 5, "ratings": 18, "ratingAvg": 4.6
  },
  "previous": { "…": "aynı alanlar, hemen önceki aynı uzunlukta dönem" },
  "daily": [ { "day": "2027-03-01", "…": "current ile aynı sayılar; openRate ve ratingAvg yok" } ],
  "group": "week",
  "groups": [ { "key": "2027-03-01", "from": "2027-03-01", "to": "2027-03-07", "…": "current ile aynı sayılar; openRate yok" } ],
  "payments": { "count": 40, "total": 700000, "payers": 31, "average": 17500, "refunds": 1, "refundTotal": 20000, "net": 680000, "pendingRefunds": 0, "pendingRefundTotal": 0 },
  "firstSaleStaff": { "total": 30, "items": [ { "membershipId": "…", "staffName": "Ayşe Garson", "count": 18 }, { "membershipId": null, "staffName": null, "count": 12 } ] },
  "devices": 210, "topContents": [ { "id": "…", "title": "…", "kind": "STORY", "views": 300 } ]
}
```

- **Sipariş tutarı satış raporuyla aynıdır.** `inAppSales - inAppRefunds`, uygulama siparişlerinin satış raporundaki net cirosudur. Satış kendi iş gününe, iade iadenin iş gününe yazılır; şubenin gün dönümü geçerlidir (04:00'te dönen şubede 02:00 siparişi önceki gündedir). İade günü satıştan sonraysa günün neti eksi olabilir.
- İptal edilen ve reddedilen sipariş `cancelledOrders` içindedir, sayıya ve tutara girmez.
- Henüz ödenmemiş adisyon satış raporunda yoktur; `openOrders` ve `openOrderTotal` ayrı gösterilir. `inAppOrderTotal = inAppSales - inAppRefunds + openOrderTotal`.
- `newUsers`: uygulamayı ilk kez o gün kullanan üye. `installs`: bildirimi ilk açan cihaz.
- **Grup toplamı dönem toplamına eşittir.** Tek istisna `activeMembers`: her satırda tekil kişidir, toplanmaz. Grafikte dönem sayısı için `current.activeMembers` yazılır. Kenardaki hafta, ay ve yıl dönemin içinde kalan kısımdır (`from`/`to`).
- `payments`: uygulamadan alınan ödemeler. Bankadan sonucu gelmeyen iade `pendingRefunds` içindedir, `net`ten düşmez.
- `prepaid`: `{ loads, loaded, granted, spent, balance, cards }`. Ön ödemeli ve hediye kartların dönemdeki hareketi (geri alınan yükleme ve iade düşülmüş, bedelsiz bakiye ayrı); `balance` ve `cards` döneme değil bugüne aittir. Bütün kartları kapsar, uygulamayla sınırlı değildir.
- `cardLoads`: `{ methods: [{ method, label, loads, amount }], groups: [{ key, from, to, loads, amount, methods: [{ method, loads, amount }] }] }`. Kart yüklemeleri ödeme yöntemine göre, `group` dağılımıyla (verilmezse gün). Geri alınan yükleme kendi yönteminden, geri alındığı iş gününde düşer; o gün yükleme yoksa sayı ve tutar eksi olabilir. `method` boşsa kayıtta yöntem yoktur. Dosyada her yöntemin sayısı ve tutarı ayrı sütundur. Alan yoksa sunucu eskidir, bölüm gösterilmez.
- `tips`: `{ total, count, branches: [{ branchId, name, total, count }] }`. Uygulama siparişlerinin ödenmiş adisyonlarında bırakılan bahşiş, satışın iş gününde. İki alan yoksa sunucu eskidir, bölümler gösterilmez.
- `firstSaleStaff`: uygulamayı kullanan üyelerin dönemdeki **ilk** satışını yapan personel. `staffName: null` "Personel yazılmamış" diye gösterilir. Tutar gelmez.

## 2. Dosya

`GET /mobile-admin/reports/export?businessId=…&from=…&to=…&group=month&format=xlsx` (`csv` ya da `xlsx`, varsayılan csv; `group` varsayılan `day`).

Satırlar `groups`, son satır "Toplam" (`current`). Başlıklar istek dilindedir. İndirme denetim kaydına yazılır.

## 3. Değerlendirmeler

`GET /mobile-admin/ratings?businessId=…&from=…&to=…&branchId=…&maxStars=2&page=1&pageSize=50` (`businessId` dışında hepsi isteğe bağlı; `pageSize` en çok 200).

```json
{
  "paged": true, "average": 4.6, "count": 212, "distribution": { "1": 1, "2": 1, "3": 0, "4": 0, "5": 210 },
  "from": "2027-03-01", "to": "2027-03-31", "page": 1, "pageSize": 50, "total": 2,
  "items": [ { "id": "…", "kind": "ORDER", "stars": 2, "comment": "Soğuktu", "reply": null, "createdAt": "…", "memberName": "Ece · 12345678", "branchId": "…", "branchName": "Merkez",
    "receipt": { "saleId": "…", "ticketId": "…", "receiptNo": "A-41", "ticketNumber": 41, "link": "/panel/fisler?fis=…" } } ]
}
```

- `average`, `count` ve `distribution` dönemin ve şubenin **bütün** kayıtlarındandır; `maxStars` bunları değiştirmez. Listenin satır sayısı `total`dır.
- `parts: { "product": { "average": 4.2, "count": 80 }, "service": { … } }`: ayrı puanların ortalaması yalnız onu veren kayıtlardandır, hiç yoksa `average` boştur. Satırda `productStars`, `serviceStars` (boş olabilir) ve `products` (fişin ürünleri, en çok 8 ad; kişinin o şubede `SALES_VIEW` yetkisi yoksa boş).
- Üye: `GET /mobile-app/extras` yanıtında `rateParts: true` varsa `POST /mobile-app/ratings` gövdesine isteğe bağlı `productStars` ve `serviceStars` (1-5) eklenir. Genel puan (`stars`) yine zorunludur. Göç: `20270301284400_urun_ve_servis_puani`.
- Tarih verilmezse bütün zamandır; sayfa verilmezse son 200 kayıt gelir.
- `receipt` boşsa kaydın siparişi ya da satışı bulunamamıştır. `link` boşsa sipariş henüz ödenmemiştir ya da kişinin o şubede `SALES_VIEW` yetkisi yoktur: bağlantı gösterilmez.

**Düşük puanın nedeni.** Liste yanıtında `causes: true` varsa `GET /mobile-admin/ratings/causes` (`businessId`, isteğe bağlı `from`, `to`, `branchId`) düşük puanlı (1-2 yıldız) fişlerde öne çıkan ürünü, üç saatlik dilimi ve mutfak beklemesini döner: `{ days, lowScores }`. Dönem verilmezse son 90 gün (`days: 90`), en çok son 5.000 puan. Üçten az düşük puanda `lowScores` `null`. Yalnız `SALES_VIEW` yetkisi olan şubelerin fişleri sayılır. İptal edilen siparişin puanı sayılmaz. Mutfak beklemesi ancak fark rastlantıyla açıklanamıyorsa yazılır. Hesap QR görüşleriyle aynıdır (`pos/qr/low-scores`).

## Hatalar

| Yanıt | Neden |
|---|---|
| 400 | Tarih biçimi, bitiş başlangıçtan önce, 731 günden uzun aralık, listede olmayan `days` ya da `group` |
| 403 | `LOYALTY_MANAGE` yok ya da işletmenin tamamını kapsamıyor |
| 404 | İşletme ya da `branchId` bulunamadı |

**Memnun kalmayanların konuları.** `GET /mobile-admin/ratings` yanıtındaki `topics` (`{ comments, topics: [{ key, count }] }` ya da `null`), seçilen dönem ve şubede 3 yıldız ve altı puanla yazılan yorumlarda en az üç kez geçen konulardır; son 5.000 yoruma bakılır. `topic=WAIT` gibi bir konu verilince liste ve `total` o yorumlara daralır, ortalama ve `count` değişmez. Sözlük QR görüşleriyle aynıdır (`pos/qr/feedback-topics`). Alan yoksa sunucu eskidir, `topic` göndermeyin.
