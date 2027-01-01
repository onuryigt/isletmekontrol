# Caride adisyon seçerek kapatma ve carinin aldığı ürünler: ekran sözleşmesi

Kasa ekranı yapıldı; panelin tahsilat ekranı (7. bölüm) yapılmadı. Kurallar `docs/pos-5.md` "Cari tahsilatın adisyonlarla eşleşmesi" bölümündedir. Tutarlar kuruştur.

**Yetenek bayrakları** `GET /pos/accounts` ve `GET /pos/accounts/:id` kökündedir:

- `acceptsTickets: true`: sunucu adisyon seçimini bilir. Yoksa ekran bugünkü gibi çalışır, `tickets` göndermez.
- `canReverseCollection`: giren kişi tahsilat geri alabilir (`POS_ACCOUNT_MANAGE` ve `POS_PAYMENT_VOID`). `false` ise düğme gösterilmez.

Aşağıdaki `/pos/accounts` uçlarının tümü `POS_ACCOUNT_MANAGE` ister (`403 POS_ACCOUNT_NOT_ALLOWED`). Cari kapalıysa `409 ACCOUNTS_DISABLED`, başka işletmenin carisinde `404`.

## 1. Açık adisyonlar

`GET /pos/accounts/:id/open-tickets`

```json
{
  "items": [
    { "id": "…", "ticketId": "…", "ticketNumber": 41, "saleId": "…", "at": "2027-03-01T10:00:00.000Z",
      "amount": 30000, "paid": 10000, "remaining": 20000, "unmatched": 0, "due": 20000,
      "status": "PARTIAL", "dueAt": "2027-03-31T10:00:00.000Z", "overdue": false, "overdueDays": 0 }
  ],
  "truncated": false,
  "totals": { "remaining": 20000, "unmatched": 0, "advance": 0, "balance": -20000, "due": 20000 },
  "aging": { "notDue": 20000, "days30": 0, "days60": 0, "days90": 0, "older": 0 }
}
```

- Eskiden yeniye sıralıdır; kapanan adisyon gelmez. En çok 500 satır, fazlası varsa `truncated: true`; toplamlar her zaman tamdır.
- `amount` iadeleri düşülmüş borç, `paid` eşleşen tahsilat, `remaining` kalan. Seçimde `id` kullanılır. `ticketId` boşsa borç adisyona bağlı değildir (eski kayıt), yine seçilebilir.
- `unmatched`: bu özellikten önceki, hangi adisyonu kapattığı bilinmeyen tahsilatın karşıladığı varsayılan pay. `due = remaining - unmatched` bugün istenecek tutardır; tutar kutusunu **`due`** ile doldurun.
- `status`: `OPEN` açık, `PARTIAL` kısmen kapandı, `UNMATCHED` eski tahsilatla karşılanmış görünüyor ama eşleşmemiş.
- Her an: `balance = unmatched + advance - remaining`.
- `aging` kapanmamış borcun vadesini geçen güne göre dağılımıdır: günü gelmemiş, 1-30, 31-60, 61-90, daha eski.

## 2. Seçerek tahsilat

`POST /pos/accounts/:id/collect`: bugünkü alanlara isteğe bağlı `tickets` eklendi.

```json
{ "clientRequestId": "…", "sessionId": "…", "amount": 40000, "method": "CASH",
  "tickets": [ { "id": "B", "remaining": 30000 }, { "id": "A", "amount": 10000, "remaining": 30000 } ] }
```

- Para dizideki sırayla dağılır. `amount` o adisyona yazılacak en çok tutardır, verilmezse kalanı.
- `remaining` ekranda görünen kalandır; **her zaman gönderin**. Bu arada değiştiyse hiçbir şey yazılmaz.
- `amount` (tahsilat) indirimi içerir, bugünkü gibi. İndirim de adisyonu kapatır.
- **Borcun tamamını silme** (`discount` = `amount`): cari yanıtında `account.fullDiscount` (kasa) ya da `fullDiscount` (panel, açık adisyonlar) doğruysa kabul edilir; alan yoksa sunucu eskidir, indirim tutardan küçük olmalıdır. `note` zorunludur, yoksa 400 `COLLECTION_NOTE_REQUIRED`. Yanıtta `net: 0`; kasaya para yazılmaz, nakit sınırına girmez, geri alınca kasadan para çıkmaz.
- Seçilenlerin toplamını aşan para başka borca dağılmaz, avans kalır.
- `expectedBalance`: ekranda görünen bakiye (`totals.balance`). `acceptsExpectedBalance: true` ise **her tahsilatta gönderin**, avansta da. Ayrıntı: `docs/pos-8.md` "Cari tahsilatın tekrarı".
- `tickets: []` seçim yok demektir: en eski borçtan başlanır, yanıtta sonuç gelir. Alan hiç gönderilmezse dağıtım yine en eskidendir, yanıt eski biçimindedir.

Yanıta eklenen alan (`tickets` gönderildiyse):

```json
{ "matching": { "advance": 0, "tickets": [
  { "id": "B", "ticketId": "B", "ticketNumber": 42, "amount": 30000, "remaining": 0, "closed": true },
  { "id": "A", "ticketId": "A", "ticketNumber": 41, "amount": 10000, "remaining": 20000, "closed": false } ] } }
```

Gösterim: "#42 kapandı", "#41: 200 TL kaldı", varsa "50 TL avans kaldı". `duplicate: true` yanıtında `matching` ilk kaydın sonucudur.

| Kod | HTTP | Ekran ne yapar |
| --- | --- | --- |
| `ACCOUNT_TICKET_SETTLED` | 409 | Seçilen adisyonun borcu kapanmış (ör. öteki kasa). Listeyi yeniler, yeniden seçtirir. |
| `ACCOUNT_TICKET_CHANGED` | 409 | Kalanı değişmiş; yanıtta `ticketId`, `ticketNumber`, `remaining`. Listeyi yeniler. |
| `ACCOUNT_BALANCE_CHANGED` | 409 | Bakiye bu arada değişmiş; yanıtta `balance`. Yeni bakiyeyi gösterir, yeniden onaylatır. |
| `ACCOUNT_SELECTION_INVALID` | 400 | Aynı adisyon iki kez seçilmiş ya da seçilen tutarlar tahsilattan fazla. |
| `REQUEST_ID_REUSED` | 409 | Aynı kimlik başka içerikle ya da başka seçimle gönderilmiş. |

Reddedilen istek hiçbir şey yazmaz ve kimliği tüketmez.

## 3. Eşleşmemiş para

`POST /pos/accounts/:id/match` gövde `{ "tickets": ["A"] }` ya da `{}` (en eskiden). Duran avansı ve eşleşmemiş eski tahsilatı bağlar; bakiye değişmez, tekrarı zararsızdır. Boş dizi hiçbir şey bağlamaz. `totals.advance` ve `totals.due` birlikte sıfırdan büyükse (ör. ödenmiş adisyon iade edildi, başka adisyon açık) önce bu düğmeyi önerin: müşterinin duran parası varken aynı borç yeniden istenmez. Yanıt: 1. bölümdeki nesne ve `"matched": 5000`.

## 4. Tahsilatı geri alma

`POST /pos/accounts/:id/collections/:entryId/reverse` gövde `{ "reason": "Yanlış cari", "sessionId": "…" }`. `reason` zorunlu, 1-200 karakter. İndirimi de geri alınır, kapattığı adisyonlar yeniden açılır.

Yanıt: `account` (güncel bakiye), `entry` (`balanceAfter` taşımaz), 1. bölümün alanları ve daha önce geri alınmışsa `duplicate: true`. `entry.reversal`: `{ "at", "byName", "reason", "entryId" }`. `entryId` doluysa tahsilatın kasası sayılmıştı: eski kayıt durur, para bugünkü açık kasadan çıkar ve bu kimlikle "Tahsilat iadesi" satırı oluşur. Kişiye "Nakit açık kasadan verilecek" denmelidir.

| Kod | HTTP | Anlamı |
| --- | --- | --- |
| `COLLECTION_REVERSE_NOT_ALLOWED` | 403 | Yetki yok |
| `COLLECTION_NOT_FOUND` | 404 | Bu caride böyle tahsilat yok |
| `COLLECTION_OTHER_BRANCH` | 409 | Yalnız alındığı şube geri alabilir |
| `DRAWER_REQUIRED`, `DAY_CLOSED`, `POS_DRAWER_SESSION_CHANGED` | 409 | Bugünkü kasa kuralları |

Kartla alınan tahsilatta cihaza iade gönderilmez; kart iadesi cihazdan ayrıca yapılır.

## 5. Hareket satırları

`GET /pos/accounts/:id` `entries[]` satırlarına eklendi:

- Tahsilat ve düzeltmede `match: { status, matched, free, tickets: [{ ticketId, ticketNumber, amount }] }`. `status`: `MATCHED`, `ADVANCE` (avansı var), `UNMATCHED` ("eşleşmemiş", bu özellikten önceki kayıt).
- Harcamada `match: { status: "OPEN" | "PARTIAL" | "PAID", paid, remaining }`.
- Geri alınan satırlarda `match` yoktur.

## 6. Carinin aldığı ürünler (panel, cari sayfası)

`GET /finance/parties/:id/pos-products?from=2027-03-01&to=2027-03-31` (tarihler isteğe bağlı; yetki cari ekstresiyle aynı, kişinin gördüğü şubeler)

```json
{ "party": { "id": "…", "name": "…" }, "from": "2027-03-01", "to": "2027-03-31", "total": 55700,
  "items": [
    { "kind": "PRODUCT", "menuItemId": "…", "name": "Kebap", "quantity": 1.5, "amount": 45000, "lastPurchase": "2027-03-20" },
    { "kind": "SERVICE", "menuItemId": null, "name": null, "quantity": null, "amount": 1000, "lastPurchase": "2027-03-20" },
    { "kind": "UNLISTED", "menuItemId": null, "name": null, "quantity": null, "amount": 700, "lastPurchase": "2027-03-02" } ] }
```

`SERVICE` "Servis ücreti", `UNLISTED` "Ürünü kayıtlı olmayan satış" yazılır. Hesabın yarısı cariye yazıldıysa miktar da yarımdır. İade, satışın iş gününden düşer.

Dosya: `GET /finance/parties/:id/pos-products/export?format=csv|xlsx&from=&to=`.

## 7. Panelden tahsilat (cari sayfası)

Panel oturumuyla çalışır, terminal kimliği istemez. Yol: `/pos-admin/branches/:branchId/accounts/...`; `branchId` parayı alan şubedir, carinin işletmesinden seçtirilir. Yetki o şubede `POS_ACCOUNT_MANAGE` (`403`). Uç yoksa (`404`, `code` alanı boş) sunucu eskidir, düğmeyi göstermeyin.

| Uç | İş |
| --- | --- |
| `GET :id/open-tickets` | 1. bölümdeki nesne ve `methods: [{ key, label }]`, `canDiscount`, `canReverseCollection` |
| `POST :id/collect` | 2. bölüm; `sessionId` göndermeyin, `clientRequestId`, `expectedBalance` ve `tickets[].remaining` her zaman gönderilir |
| `GET requests/:clientRequestId` | Yanıtı kaybolan tahsilatın sonucu (`recorded`) |
| `POST :id/match` | 3. bölüm |
| `POST :id/collections/:entryId/reverse` | 4. bölüm; `sessionId` göndermeyin |

- Panelden yalnız `methods` içindekiler alınır: EFT / havale, hesaba ödeme, diğer. Bu para hiçbir kasaya girmez, kasanın beklenen nakdini değiştirmez; o iş gününün cari tahsilat toplamında görünür.
- Nakit ve kart çekmecede ve cihazın gün sonunda sayılır. Panelden alınmak ya da geri verilmek istenirse `409 COLLECTION_NEEDS_TILL`; kişiye "Nakit ve kart tahsilatını kasadan alın" deyin.
- Buradaki bakiye satış ekranı carisidir (veresiye). Faturalı cari hesabın tahsilatından ayrıdır; iki tutarı toplamayın.

### Almayı bıraktığı ürünler

Ürün yanıtında `dropped: true` varsa `GET /finance/parties/:id/pos-products/dropped` son 180 günden `{ days, items }` döner (en çok 10, aylık tutarı büyük olan üstte). Satırda ürünün alındığı gün (`days`), ilk ve son alınışı arasındaki alışveriş günü (`of`), sonraki alışveriş günü (`since`) ve alındığı dönemin 30 günlük tutarı (`monthly`) vardır.

- Ürün en az 4 ayrı günde alınmış olmalı; ilk alıştan sonraki alışverişlere rastgele dağılsaydı son `since` alışverişte hiç alınmama olasılığı 0,1 / bakılan ürün sayısından küçük olmalı.
- Alışveriş başına harcama da en az ürünün payının yarısı kadar düşmüş olmalı: yerine başka ürün alan cari yazılmaz.
- Cari hiç gelmiyorsa ürün bırakılmış sayılmaz. İade edilen kalem alınmış sayılmaz; satıştan kalkmış ya da carinin aldığı şubelerde satışa kapatılmış ürün yazılmaz. Cari başka şubeden alıyor olabileceği için yalnız bütün şubeleri görene açıktır (`dropped: false`, uç 403).
