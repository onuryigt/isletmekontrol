# Sadakatte ürün seçimi ve pazaryeri komisyonu: ekran sözleşmesi

Sunucu ve panel ekranı hazır; kasada ve misafir menüsünde gösterim yapılmadı. Yeni alanların hepsi isteğe bağlıdır; bugünkü ekranlar ve kesintideki eski kasalar aynen çalışır. Tutarlar kuruş, oranlar on binde (100 = %1), `message` kişinin dilindedir.

**Yetenek bayrakları** (yoksa sunucu eskidir, yeni alan göndermeyin; eski sunucu bilinmeyen gövde alanına `400` döner):

- `GET /loyalty/program` yanıtında `products` varsa 1. bölüm açıktır.
- `GET /pos/delivery/:branchId` yanıtında pazaryeri kanalının `commission` nesnesi varsa 2. bölüm açıktır.

## 1. Damga ve puan kazandıran, ödül olabilen ürünler

Seçim işletme düzeyindedir: bütün şubelerde, kopyalanan yeni şubede de kendiliğinden geçerlidir. Adisyon, açıldığı andaki seçimi kullanır; açıkken değişen seçim ona işlemez.

### Okuma: `GET /loyalty/program?businessId=` ve `GET /pos-admin/loyalty?businessId=`

```json
{
  "products": {
    "mode": "SELECTED",
    "earn": { "all": false, "items": [], "categories": [{ "id": "…", "name": "İçecek" }] },
    "reward": { "all": false, "items": [{ "id": "…", "name": "Latte" }], "categories": [] }
  },
  "categories": [{ "id": "…", "name": "Sıcak", "parentId": "…" }]
}
```

- `mode`: `ALL` seçim yok, `SELECTED` seçim var, `PRODUCT` ürün puanı kullanılıyor (listeler ürün puanı ayarından gelir, bu seçim geçersizdir).
- `categories` yalnız `/pos-admin/loyalty` yanıtındadır (seçim ağacı için). Kategori, alt kategorilerini de kapsar.
- Seçilen ürünlerin hepsi sonradan silindiyse `all: false` ve boş liste gelir. Boş listeyi geri kaydetmeyin; boş liste "bütün ürünler" demektir.

### Kayıt: `PUT /loyalty/program` ve `PUT /pos-admin/loyalty`

Bugünkü gövdeye eklenir. Yetki değişmedi.

```json
{ "earnScope": { "itemIds": [], "categoryIds": ["…"] }, "rewardScope": null }
```

Gönderilmeyen taraf aynen kalır; `null` ya da iki boş liste bütün ürünlerdir. En çok 2.000 ürün ve 500 kategori. Başka işletmenin ya da silinmiş ürünün kimliği `400`.

### Kasa: `GET /pos/tickets/:id/loyalty`

```json
{ "products": { "mode": "SELECTED", "earnLineIds": ["…"], "rewardLines": [{ "lineId": "…", "name": "Latte", "amount": 10000 }] }, "suggestedAmount": 10000, "suggestedLineId": "…" }
```

- `products: null` program yok. `rewardLines: null` her ürün ödül olabilir. `earnLineIds` sırası garanti değildir.
- `suggestedAmount` ve `suggestedLineId` seçimi zaten hesaba katar; bugünkü ekran değişmeden doğru tutarı önerir.

Seçilen kalem ödül olamıyorsa ya da tutar fazlaysa ödeme `422` döner:

```json
{ "statusCode": 422, "code": "LOYALTY_REWARD_SCOPE", "message": "…", "maxAmount": 10000, "lineId": "…" }
```

### Müşteriye gösterim

- QR menü, gel-al menüsü ve kiosk: program açıksa en üstte `loyalty: { type, name, mode }`, her üründe `loyalty: { earn, reward }`. Program ya da modül kapalıysa alan yoktur.
- `GET /pos/loyalty-join` yanıtında `products`, `GET /mobile-app/me` yanıtında `program.products` (yukarıdaki biçimde).

## 2. Pazaryeri komisyon oranı

Girilmemiş oran artık %0 sayılmaz. Oran şube ve kanal başına başlangıç gününden geçerlidir; siparişe geldiği günün oranı yazılır. Şubenin paket servis ayarı olduğu için şube kopyalamada yeni şubeye geçmez.

### Okuma: `GET /pos/delivery/:branchId`

```json
{ "platforms": [{ "platform": "GETIR", "commissionBp": 0, "commission": { "rateBp": null, "history": [{ "from": "2027-03-01", "rateBp": 1500, "byName": "Ayşe" }, { "from": null, "rateBp": 1000, "byName": "Önceki ayar" }] } }] }
```

`rateBp: null` → "Oran girilmedi". `from: null` → başlangıcı bilinmeyen eski oran. `commissionBp` bugünkü ekran için sayı kalır (girilmemişse 0).

### Kayıt: `POST /pos/delivery/:branchId/commission`

```json
{ "platform": "GETIR", "from": "2027-03-01", "rateBp": 1500 }
```

`200 { "platform": "GETIR", "rateBp": 1500, "history": [...], "filled": 12 }`. `filled`: o aralıkta oranı girilmemişken tamamlanan sipariş sayısı; yazılmış oran değişmez.

- `rateBp` zorunludur, yoksa `400`. `0` gerçekten komisyonsuz, `null` girilmedi.
- `from` verilmezse bugündür; en çok bir yıl sonrası, yoksa `400`.
- Yetki paket servis ayarlarıyla aynıdır; başka hesabın şubesi `404`.
- Yeni form `POST …/platform` gövdesinde `commissionBp` göndermesin (artık isteğe bağlı). Bugünkü ekran okuduğu sayıyı geri gönderirse oran değişmez; farklı sayı bugünden başlayan orandır, `0` ise bugünden sonrası için "girilmedi" demektir.

### Raporlar

| Yer | Oran eksikse |
|---|---|
| `GET /pos/delivery/:branchId/orders`, `channels[]` | `commissionMissing` eksik sipariş sayısıdır (0 olabilir). `commission`, `net` ve `profit` sayı kalır ama **eksiktir**: yalnız oranı bilinen siparişlerin komisyonunu içerir. `commissionMissing > 0` ise üçünün yerine "Oran girilmedi" yazın |
| Aynı ekranın CSV dosyası | Komisyon ve net yerine "Oran girilmedi", kâr boş |
| `GET /sales-reports/channels` | Satır, toplam ve "Paket platformları" bölümünde `commission`, `after`, `diff` `null`; `commissionMissing` yalnız sıfırdan büyükse gelir. Kart ipucu "Komisyon oranı girilmedi", `notes` içinde sayısı yazar. CSV, Excel ve PDF "Oran girilmedi" yazar |
| `POST /pos/delivery/:branchId/settlement/:platform` | Satırda `commissionMissing: true`, `estimatedCommission: null`, `issues` içinde `COMMISSION`. Bugünkü ekran kabul eder; yeni ekran bu işaret varken `COMMISSION` metni yerine "Komisyon oranı girilmedi" yazsın. `CONFLICT` yalnız kayıt gerçekten çelişkiliyse gelir (`ekran/kanal-komisyonu` dalındaki `rateMissing` ve `receiptConflict` alanları kalktı) |
