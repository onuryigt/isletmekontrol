# Üye raporları ve sadakat kayıtları: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni sorgu ve gövde alanlarının hepsi isteğe bağlıdır; bugünkü istekler aynen çalışır, yanıtlara yalnız alan eklendi. Tutarlar kuruştur. Puan alanları programın birimindedir (para puanda kuruş, damgada adet). Hiçbir okuma ucu bakiyeyi değiştirmez.

**Yetenek bayrakları**

- `GET /loyalty/scope` → `memberReport: true`: 1, 2 ve 3. bölüm.
- `GET /loyalty/scope` → `memberActivity: true`: paket ve hediye kartı hareketleri (son bölüm).
- `GET /pos-admin/loyalty?businessId=…` → `recordFilters: ["branchId", "source"]`: 4 ve 5. bölüm.

Bayrak yoksa sunucu eskidir; yeni alan göndermeyin (tanımadığı alana `400` verir).

**Yetki:** hepsi `LOYALTY_MANAGE`. 1. ve 2. bölümde şube yetkilisi yalnız kendi şubelerini görür. 4 ve 5. bölüm işletmenin tamamında yetki ister, bugünkü gibi.

## 1. Üye raporu

`GET /loyalty/member-report?businessId=…&branchId=…&from=2026-12-01&to=2026-12-31&list=all&sort=spend&dir=desc&q=&limit=50&offset=0`

| Alan | Değer |
|---|---|
| `from`, `to` | İş günü, iki uç dahil. Verilmezse son 30 gün; en çok bir yıl |
| `list` | `all` (varsayılan), `once` dönemde bir kez gelenler, `lost` gelmeyi bırakanlar (aşağıda) |
| `sort` | `spend` (varsayılan) çok harcayan, `visits` çok gelen, `average`, `earned`, `redeemed`, `lastVisit`, `name`; `lost` listesinde ayrıca `away`, `monthly` |
| `dir` | Verilmezse `desc`; `name` için `asc` |
| `q` | Ad, kart kodu ya da telefonun en az üç hanesi |
| `limit` | 1-200, varsayılan 50 |

```json
{
  "from": "2026-12-01", "to": "2026-12-31", "timezone": "Europe/Istanbul", "currency": "TRY",
  "list": "all", "total": 2, "counts": { "all": 2, "once": 1 },
  "sales": { "net": 160000, "receipts": 9, "members": { "net": 119000, "receipts": 6 }, "others": { "net": 41000, "receipts": 3 } },
  "totals": { "visits": 7, "spend": 119000, "manualSpend": 40000, "earned": 15900, "redeemed": 5000, "adjusted": 0, "expired": 0 },
  "items": [{
    "id": "…", "name": "Ayşe Üye", "code": "12345678", "phone": "0532 123 45 67",
    "visits": 6, "receipts": 6, "manualVisits": 0, "spend": 115000, "refunds": 30000, "average": 19167, "manualSpend": 0,
    "earned": 11500, "redeemed": 5000, "adjusted": 0, "expired": 0, "balance": 6500, "lifetimeVisits": 14, "lastVisitAt": "2026-12-20T14:05:00.000Z"
  }]
}
```

- `spend`, `net` ve `receipts` satış raporuyla (`GET /sales/summary`) aynı tanımdır: iade ve ciro dışı tutar düşülmüş. `members + others` raporun toplamına eşittir. İade, asıl fişin üyesinden düşer.
- `sales.net`, `sales.receipts` ve `sales.others` yalnız `SALES_VIEW` yetkisi olana döner. Yoksa alan hiç gelmez; ekran o satırı gizlemelidir.
- `visits` = `receipts` + `manualVisits`. Elle verilen puan (`manualSpend`) kasa cirosunda olmadığı için `spend`'e katılmaz; ayrı sütunda gösterin.
- `counts` arama metnine uyar, `list` seçimine uymaz: iki sekmenin sayısı için kullanın. `totals` listenin tamamıdır, sayfanın değil.
- `earned`, `redeemed`, `adjusted`, `expired` geri alınmamış hareketlerin toplamıdır. Bu sütunlar ve `manualVisits` işletme saatindeki takvim gününe, `spend` ve `receipts` satış raporu gibi iş gününe göre toplanır: gün başlangıcı gece yarısından sonra olan işletmede 01.30'daki fişin tutarı önceki günde, puanı sonraki gündedir. Ayrıca şube seçiliyken şubesiz düzeltmeler girmez. `balance` ve `lifetimeVisits` dönemden ve şubeden bağımsızdır.
- Silinen üyenin alışverişi `others` içindedir.

**Gelmeyi bırakanlar** (`list=lost`; `GET /loyalty/scope` → `lostMembers: true`): dönemde en az üç haftaya yayılan dört ayrı gün gelmiş, sonra genelde geldiği aranın üç katından ve 14 günden uzun süre gelmemiş üyeler. `from` verilmezse son bir yıla bakılır. Satıra `usualGapDays` (araların ortancası), `awayDays` ve `monthlySpend` (düzenli geldiği sürede ayda net harcaması; süre bir aydan kısa sayılmaz), `counts`'a `lost`, `totals`'a `monthlySpend` eklenir. Başka şubeye gelen üye, orada puan kazanmasa da kaybedilmiş sayılmaz; `awayDays` ise yalnız bakılan şubelerdendir. Arşivlenen üye listeye girmez. Bitiş günü geçmişteyse gelmediği gün o güne göre sayılır, sonradan dönen yine girmez.

**Dosya:** `GET /loyalty/member-report/export` aynı süzgeçler + `format=csv|xlsx` (varsayılan `csv`). En çok 20.000 satır; satır sayısı `X-Export-Rows` başlığındadır. Başlıklar istek dilindedir.

## 2. Üyenin dönem serisi

`GET /loyalty/members/:id/series?size=week&from=…&to=…&branchId=…` (`size`: `day` varsayılan, `week`, `month`). Aralık verilmezse son 30 gün, 8 hafta ya da 3 ay.

```json
{
  "memberId": "…", "size": "week", "from": "2026-12-01", "to": "2026-12-14", "currency": "TRY",
  "points": [{ "key": "2026-11-30", "from": "2026-12-01", "to": "2026-12-06", "visits": 2, "spend": 8000, "manualSpend": 0, "earned": 800, "redeemed": 0 }],
  "totals": { "visits": 2, "spend": 8000, "manualSpend": 0, "earned": 800, "redeemed": 0 }
}
```

Boş dönem de satır olarak gelir. Hafta pazartesi başlar; kenar dönemler aralığa kırpılır (`from`, `to`). Toplam, aynı aralıkta 1. bölümdeki satıra eşittir.

## 3. Kişisel alanlar

`GET` ve `PUT /loyalty/members/:id/birthday` yanıtına `birthYear` (sayı ya da `null`) ve `gender` (`FEMALE`, `MALE`, `OTHER` ya da `null`) eklendi.

```json
{ "birthMonth": 5, "birthDay": 3, "birthYear": 1990, "gender": "FEMALE" }
```

Gönderilmeyen alan değişmez, `null` siler. `birthYear` 1900 ile bu yıl arasıdır. İkisi de isteğe bağlıdır, ekran zorunlu göstermemelidir. **Kimlik numarası istenmez; alanı yoktur.** Üye silinince bu bilgiler de silinir.

## 4. Hareketler, adisyonlar, ürünler

`GET /pos-admin/loyalty/records` ucuna iki süzgeç eklendi; öteki süzgeçlerle (`kind`, `status`, `from`, `to`, `memberId`, `q`) birlikte çalışır:

- `branchId`: `history`, `tickets`, `products` görünümünde işlemin şubesi, `cards` görünümünde kartın açıldığı şube.
- `source` (yalnız `history`; `GET /loyalty/transactions` ucunda da var):

| `source` | Gösterilecek ad |
|---|---|
| `SALE` | Satış |
| `MANUAL` | Elle |
| `GIFT` | Hediye |
| `GIFT_RETURN` | Hediye iadesi |
| `TRANSFER` | Üyeler arası puan |
| `BIRTHDAY` | Doğum günü |
| `REFUND` | İade |
| `EXPIRY` | Süre dolumu |

`kind` değişmedi: hediye harcaması bugünkü gibi `ADJUST` türündedir, düzeltmeden `source` ile ayrılır. Hareket satırına eklenenler (iki uçta da):

```json
{ "source": "SALE", "branchId": "…", "branchName": "Merkez", "ticketId": "…", "ticketNumber": 12,
  "items": [{ "name": "Kebap", "quantity": 1, "total": 30000 }] }
```

- `items`: satışın ürünleri; hediyede hediyenin adı (`total: 0`); elle düzeltmede boş dizi.
- `ticketId` başka kasadan gelen fişte `null` olabilir. Doluysa 5. bölümdeki dökümü açın.
- Bu sürümden önce reddedilmiş kullanımların şubesi bilinmez: `branchName: null` gelir ve şube seçiliyken listelenmez. Elle düzeltmenin de şubesi yoktur.

Adisyon satırına (`view=tickets`) `branchId`, `branchName`, `productDiscount`, `ticketDiscount` eklendi. `productDiscount + ticketDiscount = amount`, iadeden sonra da kuruşu kuruşuna.

`GET /pos-admin/loyalty/records/export` artık `view=products` için de iner (önceden `400`). Hareket dosyasına Kaynak, Şube, Adisyon no; adisyon dosyasına Ürün indirimi, Adisyon indirimi, Şube sütunları sona eklendi.

## 5. Adisyon dökümü

`GET /pos-admin/loyalty/records/tickets/:id?businessId=…`

```json
{
  "id": "…", "number": 12, "status": "PAID", "createdAt": "…", "closedAt": "…", "branchId": "…", "branchName": "Merkez",
  "memberId": "…", "name": "Ayşe Üye", "total": 36000, "refundedTotal": 0,
  "amount": 5333, "productDiscount": 2000, "ticketDiscount": 3333,
  "items": [{ "name": "Kebap", "quantity": 1, "total": 30000 }],
  "discounts": [
    { "paymentId": "…", "type": "PRODUCT", "amount": 2000, "net": 2000, "createdAt": "…", "products": [{ "name": "Çay", "quantity": 1, "amount": 2000 }] },
    { "paymentId": "…", "type": "TICKET", "amount": 3333, "net": 3333, "createdAt": "…", "products": [] }
  ],
  "movements": [{ "id": "…", "kind": "REDEEM", "source": "SALE", "points": -2000, "amount": 2000, "reversed": false, "createdAt": "…" }]
}
```

`amount` verilen indirim, `net` iadeden sonra kalandır; başlıktaki toplamlar `net`'lerin toplamıdır. İndirimler ile puan hareketlerini iki ayrı listede gösterin. Üye, listedeki satırdakiyle aynıdır; puanı yazılmamış (`missingPoints`) adisyonda `movements` boş gelir. Üyesi olmayan adisyon `404` verir. `reversed: true` olan hareket bakiyeye sayılmaz.

## 6. Uyarılar

`GET /pos-admin/loyalty/control/flags` yeni kural döner: `FREQUENT_CANCEL`. Üyenin 30 gün içinde üç ya da daha çok ayrı adisyonu iptal veya iade edildiyse çıkar. Aynı adisyonun ödeme silme, iptal ve iadesi bir kez sayılır. `count` adisyon sayısıdır. İnceleme ucu aynıdır; incelenen uyarı, üyenin yeni bir iptali ya da iadesi olursa yeniden açılır.

`ruleLabel` ve `rules` istek dilinde gelir, ekranda ayrıca çevirmeyin. Gün ve gece (01:00-05:00) kuralları hareketin şubesinin saatiyle işler; şubesiz harekette işletmenin saati kullanılır.

## Hata kodları

| Durum | Ne zaman |
|---|---|
| `400` | Geçersiz alan, ters tarih, bir yılı aşan aralık, gelecekteki doğum yılı |
| `403` | Yetki yok, yetki dışı ya da başka işletmenin şubesi |
| `403 MODULE_DISABLED` | Sadakat modülü kapalı (`/loyalty/*`) |
| `404` | İşletme, üye ya da adisyon bu hesapta yok; adisyonun üyesi yok |
| `409 MIXED_CURRENCY` | 1 ve 2. bölüm: dönemde birden çok para birimi var; `currencies` listesi gelir. Şube ya da dönem daraltılmalı |

## Paket ve hediye kartı hareketleri

`GET /loyalty/activity?businessId=…&branchId=&memberId=&q=&type=&from=&to=&limit=100&offset=0`. Süzgeçler isteğe bağlıdır; aralık verilmezse son 30 gün. Yetki `LOYALTY_MANAGE`; şube yetkilisi yalnız kendi şubelerini görür.

`q` üyenin adında (büyük-küçük ve Türkçe harf ayrılmaz), telefonunda ya da kart kodunda arar, en çok 60 karakter; aynı süzgeç `GET /loyalty/transactions` ucunda da var. `GET /loyalty/scope` yanıtında `movementSearch: true` yoksa sunucu eskidir, arama gösterilmez.

| `type` | Satır |
|---|---|
| `PACKAGE_SALE` | Ürün paketi satıldı: `quantity` doğan hak, `amount` indirimler düşülmüş bedel |
| `PACKAGE_USE` | Haktan düşen ürün: `quantity` eksi, `product` ürün, `amount` boş |
| `CARD_LOAD`, `CARD_LOAD_BACK`, `CARD_GRANT`, `CARD_SPEND`, `CARD_RETURN`, `CARD_RESET` | Hediye kartı hareketi: `amount` işaretli, `balanceAfter` kalan |

- Ayrı kayıt tutulmaz: satırlar paketin, adisyonun ve kartın kendi kayıtlarından okunur. Hiçbir tutar rapora ikinci kez girmez.
- İade edilen paket, geri alınan hak ve geri alınan yükleme listede kalır, `reversed: true` döner. Aynı paketin bir kısmı iade edildiyse satır geri alınmış sayılmaz. Tek ayrım: ödemeden önce kalemden "İndirimi kaldır" ile bırakılan hak hiç kullanılmamış sayılır, satırı listeden çıkar; işlem adisyonun geçmişinde görünür.
- Aynı anda yazılan kart hareketleri (yükleme ile bonusu) kartın işlem sırasıyla gelir; en üstteki satırın `balanceAfter` değeri kartın bakiyesidir.
- Kart üyeye telefonuyla bağlanır. Telefonu olmayan ya da üyeye uymayan kart ve sahipsiz paket burada yer almaz; kendi sayfalarında görünür.
- Kart hareketi finans kaydıdır: hediye kartlarını göremeyen kişiye kart satırları gelmez, yanıtta `cards: false` yazar.
- Panelden yazılan kart hareketinin şubesi yoktur; şube seçilince listeye girmez.
- Kart numarasının yalnız son dört hanesi döner.

## Telefonu doğrulanmış üye

`GET /loyalty/members` satırlarına ve `GET /loyalty/members/:id` yanıtına `phoneVerifiedAt` eklendi: üyenin şimdiki telefonuna giden SMS kodunu en son girdiği an (uygulamaya giriş, kiosk girişi ya da ödül kodu). Telefon değişince `null` olur; kod istendikten sonra numara değiştiyse yeni numara doğrulanmış sayılmaz. Bu alandan önce girilmiş kodlar geriye dönük sayılmaz.

Liste `phoneVerified=yes` (doğrulanmış) ya da `no` (telefonu olup doğrulanmamış) ile süzülür. Yanıtta `phoneVerification: true` yoksa sunucu eskidir, süzgeç gösterilmez.

## Listeden indirime ve bildirime geçiş

"Gelmeyi bırakanlar" ve "Bir kez gelenler" listesinde iki düğme çıkar. Yeni sunucu ucu yoktur; ekran raporu sayfa sayfa okuyup üyeleri seçili bir taslak açar.

- **İndirim tanımla** (`POS_MANAGE`, kasa modülü): promosyon ekranında üyeleri seçili, kişi başına bir kez, bugünden başlayıp 30 gün süren taslak. Oranı işletme yazar. Listenin ilk 200 üyesi (kampanya sınırı).
- **Bildirim hazırla** (`MOBILE_NOTIFY`): müşteri uygulamasının Bildirimler bölümünde "Seçtiğim üyeler" taslağı. Listenin ilk 1.000 üyesi. İleti izni olmayana gitmez; bu sayıyı ekran yazar.
- Üyeler adrese yazılmaz. Kaydedilmeden hiçbir şey uygulanmaz, gönderilmez.
