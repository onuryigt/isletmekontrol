# Dış programdan ürün, seçenek ve fiyat yazma: ekran ve entegrasyon sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran ve bugünkü anahtarlar değişmeden çalışır.

## 1. Ekranda yapılacak

Ayarlar > Veri API'si, anahtar oluşturma. **Yetenek bayrağı:** `GET /api-access/keys` → `acceptsCatalogGroups: true`. Yoksa bu iki seçeneği göstermeyin.

`POST /api-access/keys` gövdesindeki `dataGroups` iki yeni değer alır:

| Grup | Ne açar | Ekranda |
|---|---|---|
| `CATALOG` | Ürün ve seçenekleri okur | "Ürün ve fiyatları okur" |
| `CATALOG_WRITE` | Okur ve yazar | "Ürün, seçenek ve fiyat yazar"; yalnız `scope: "READ_WRITE"` ile (yoksa `400`) |

```json
{ "name": "Muhasebe programı", "scope": "READ_WRITE", "dataGroups": ["CATALOG_WRITE"], "branchIds": [] }
```

- İkisi de yalnız açıkça seçilirse verilir. `dataGroups: null` olan (eski ya da "hepsi") anahtar katalogu ne okur ne yazar; listede "hepsi" yerine **"katalog dışında hepsi"** yazın.
- Bir anahtar hem satış hem katalog yazacaksa ikisi birden seçilir: `["SALES", "CATALOG_WRITE"]`.
- `branchIds` boşsa bütün şubeler. Şube seçilirse anahtar yalnız o şubenin fiyatını ve satış durumunu yazar; bunu seçimin yanında söyleyin.
- Yazılanlar işlem kayıtlarında görünür: `api.catalog_written` (isteğin özeti) ve ürün ya da grup başına `pos.item_created`, `pos.item_updated`, `pos.branch_price_set`, `pos.option_group_updated` gibi satırlar; kişi yoktur, `meta.via: "API"` ve `meta.keyPrefix` vardır. Fiyat değişikliği raporunda değiştiren `API · <anahtarın adı>` olarak çıkar.

## 2. Ortak kurallar

`Authorization: Bearer <anahtar>`. `API_ACCESS`, `SALES` ve `POS` modülleri açık olmalı. Tutarlar para birimi cinsinden, KDV dahil, en çok iki ondalık (`45.5`); oranlar yüzde (`10`).

| Uç | Sorgu | En çok |
|---|---|---|
| `GET /v1/catalog/items` | `businessId`, isteğe bağlı `branchId`, `limit` (1-200), `cursor` | |
| `GET /v1/catalog/option-groups` | aynı | |
| `POST /v1/catalog/items` | `businessId` | 5.000 satır |
| `POST /v1/catalog/option-groups` | `businessId` | 200 grup, grupta 60 seçenek |
| `POST /v1/catalog/prices` | `businessId` **ya da** `branchId` | 5.000 satır |

**Kapsam.** Ürün, seçenek ve varsayılan fiyat işletmenin bütün şubelerinde ortaktır. `businessId` ile yazmak için anahtar bütün şubelere verilmiş ya da işletmenin bütün açık şubelerini kapsıyor olmalı; değilse `403 BRANCH_SCOPE`. Şubeleri tek tek seçilmiş anahtar, yeni şube açılınca işletme genelini yazamaz olur.

**Dış kod.** `externalId` (1-100 karakter, büyük küçük harf ayrılır) sizin programınızdaki koddur. Ürün ve grup kodu işletmede, seçenek kodu kendi grubunda tekildir. Bir ürünün tek dış kodu vardır ve işletmenin bütün anahtarları aynı kodları görür: iki ayrı program yazacaksa aynı kodları kullanmalıdır.

**Yalnız gönderilen alan değişir.** `code`, `barcode`, `description` ve `prompt` için `null` ya da `""` "kaldır" demektir; öteki alanlarda `null` göndermemekle aynıdır (şube fiyatı ve `maxSelect` hariç, aşağıda).

**Tekrar.** Aynı içerik yeniden gelirse hiçbir şey değişmez, satır `unchanged` sayılır. Yanıt ulaşmadıysa aynı `Idempotency-Key` başlığıyla (1-200 karakter, boşluksuz) yeniden gönderin: istek ikinci kez uygulanmaz, ilk yanıt `replayed: true` ile döner. Böylece aradaki bir fiyat değişikliği eski istekle geri alınmaz. Değer anahtara özeldir (yenilenen anahtar eskisinin değerlerini tanır) ve 30 gün tutulur; aynı değer başka içerikle gelirse `409 IDEMPOTENCY_CONFLICT`.

**Deneme.** `?dryRun=1` her şeyi denetler, hiçbir şey yazmaz; yanıtta `dryRun: true` olur.

**Yanıt** (yazan üç uçta aynı, `200`). Hatalı satır yazılmaz, ötekileri engellemez; `errors` boş değilse satırları düzeltip yalnız onları gönderin.

```json
{
  "received": 3, "created": 1, "updated": 1, "unchanged": 0, "failed": 1, "drafted": 0, "replayed": false,
  "errors": [
    { "index": 2, "externalId": "U-3", "code": "ITEM_EXISTS", "id": "0f0c…", "message": "\"Limonata\" zaten katalogda; dış koda bağlamak için id gönderin ya da ad ve kodu değiştirin." }
  ]
}
```

`index` satırın istekteki sırasıdır (0'dan). `id` varsa çakışan Roof kaydıdır. `message` `Accept-Language` dilinde, varsayılan Türkçe; kararı `code` ile verin. `drafted`: işletmede fiyat versiyonu açık, fiyat taslağa yazıldı ve ekrandan yayınlanınca geçerli olacak.

## 3. Ürün

```json
POST /v1/catalog/items?businessId=…
{
  "reason": "Ocak listesi",
  "items": [
    { "externalId": "U-1", "name": "Latte", "category": "İçecek > Sıcak", "price": 95, "taxRate": 10, "code": "LAT", "barcode": "8690000000017",
      "saleUnit": "PIECE", "description": null, "active": true, "optionGroups": ["G-SUT"] },
    { "externalId": "U-2", "price": 110 },
    { "externalId": "U-9", "archived": true }
  ]
}
```

| Alan | Kural |
|---|---|
| `name` | 1-120. Yeni üründe zorunlu |
| `category` | "Üst > Alt", en çok 5 seviye; yoksa açılır. Tek ad yazılırsa o addaki ana ya da tek alt kategori bulunur. Yeni üründe zorunlu |
| `price` | 0-1.000.000, bütün şubelerin varsayılan fiyatı. Yeni üründe zorunlu ve hemen geçerli |
| `taxRate` | 0-100; yeni üründe yoksa 10 |
| `code`, `barcode` | En çok 30 / 3-40 karakter; işletmede tekil |
| `saleUnit` | `PIECE`, `KG`, `LODGING` |
| `active` | Satışta mı |
| `archived` | `true` arşivler (satış geçmişi kalır), `false` arşivden çıkarır |
| `optionGroups` | Seçim gruplarının dış kodları, tam liste. Ekrandan bağlanan ve dış kodu olmayan grup kalır |
| `id` | Roof'ta zaten açık ürünü dış koda bağlar |
| `reason` (gövdede) | En çok 200; fiyat değişikliği raporunda neden |

**İlk eşitleme.** Ekrandan açılmış ürün kendiliğinden bağlanmaz. `GET /v1/catalog/items` ile ürünleri alın, kendi ürünlerinizle eşleyin, `{ "externalId": "U-1", "id": "…" }` göndererek bağlayın. Aynı adla ya da kodla yeni ürün gönderirseniz ikinci ürün açılmaz, `ITEM_EXISTS` ve kimliği döner.

## 4. Seçim grubu

```json
POST /v1/catalog/option-groups?businessId=…
{ "groups": [
  { "externalId": "G-SUT", "name": "Süt", "prompt": "Hangi süt?", "kind": "OPTION", "minSelect": 1, "maxSelect": 1, "allowRepeat": false,
    "options": [ { "externalId": "TAM", "name": "Tam yağlı", "price": 0, "isDefault": true }, { "externalId": "YULAF", "name": "Yulaf", "price": 15 } ] }
] }
```

`kind`: `OPTION` ya da `PORTION` (boy: tam bir seçim, ek fiyat eksi olabilir). `maxSelect: null` sınırsız. `options` tam listedir: dış kodlu olup listede bulunmayan seçenek arşivlenir, geri gelince açılır; ekrandan eklenen seçenek kalır, aynı adla gönderilirse dış koda bağlanır. `options` hiç gönderilmezse seçenekler değişmez. Satış kategorisinden dolan grupta `options` gönderilmez ve `kind` değişmez; adı ve seçim sayıları yazılır. Önce grupları, sonra ürünleri gönderin.

## 5. Fiyat

```json
POST /v1/catalog/prices?businessId=…   { "prices": [ { "externalId": "U-1", "price": 99 } ], "reason": "Zam" }
POST /v1/catalog/prices?branchId=…     { "prices": [ { "externalId": "U-1", "price": 105, "available": true }, { "externalId": "U-2", "price": null } ] }
```

`businessId`: varsayılan fiyat; yalnız `price`. `branchId`: yalnız o şube; `price: null` şubenin özel fiyatını kaldırır, `available: false` ürünü o şubede satıştan çeker. Fiyat versiyonu açıkken şu anki fiyatı göndermek taslakta bekleyen fiyatı geri çeker.

## 6. Okuma

`{ "items": [...], "nextCursor": "…" | null }`; kimliğe göre sıralı, arşivdekiler dahil.

```json
{ "id": "…", "externalId": "U-1", "name": "Latte", "code": "LAT", "barcode": null, "category": "İçecek > Sıcak", "price": 95, "taxRate": 10, "saleUnit": "PIECE",
  "kind": "ITEM", "active": true, "archived": false, "optionGroupIds": ["…"], "updatedAt": "…", "branchPrice": 105, "available": true }
```

`branchPrice` (`null`: varsayılan geçerli) ve `available` yalnız `branchId` ile gelir. `kind: "SET"` menü ürünüdür; bileşenleri dışarıdan yazılmaz.

Seçim grubu:

```json
{ "id": "…", "externalId": "G-1", "name": "Boy", "prompt": null, "kind": "PORTION", "minSelect": 1, "maxSelect": 1, "allowRepeat": false, "archived": false, "updatedAt": "…",
  "itemLimits": [{ "itemId": "…", "minSelect": 0, "maxSelect": 2 }],
  "options": [{ "id": "…", "externalId": "S-1", "name": "Büyük", "price": 20, "isDefault": false, "active": true, "taxRate": null, "multiplier": 1.5, "branchPrice": 25 }] }
```

| Alan | Anlamı |
| --- | --- |
| `itemLimits` | Grubun sınırından ayrılan ürünler; yoksa boş liste. `minSelect` ya da `maxSelect` `null` ise o ürün için grubun sınırı geçer |
| `options[].taxRate` | Seçeneğin kendi KDV oranı, yüzde; `null`: ürünün oranı |
| `options[].multiplier` | Yalnız boyda (`kind: "PORTION"`): boylu fiyat = ürün fiyatı × çarpan + fark; `null`: çarpan yok |
| `options[].branchPrice` | Şubenin fiyat farkı, lira; yalnız `branchId` ile gelir, `null`: `price` geçerli |

Bu dört alan yalnız okunur (bkz. §8). Anlamları [`secenek-sinir-fiyat-boy.md`](secenek-sinir-fiyat-boy.md) ile aynıdır.

## 7. Hatalar

İsteğin bütünü:

| Durum | `code` | Neden |
|---|---|---|
| 400 | `VALIDATION` | Gövde ya da sorgu geçersiz; bilinmeyen alan da hatadır |
| 401 | | Anahtar yok, iptal ya da süresi dolmuş |
| 403 | `SCOPE` | Anahtarda `CATALOG` / `CATALOG_WRITE` yok |
| 403 | `BRANCH_SCOPE` | Şube ya da işletmenin bütünü anahtarın kapsamında değil |
| 403 | `MODULE_DISABLED` | Modül hesapta ya da etkilenecek şubelerden birinde kapalı |
| 403 | `ACCOUNT_READ_ONLY` | Hesap salt okunur (abonelik bitmiş): okuma açık, yazma kapalı |
| 404 | `NOT_FOUND` | İşletme ya da şube yok ya da arşivde |
| 409 | `IDEMPOTENCY_CONFLICT` | Aynı değer başka içerikle kullanılmış |
| 409 | | Ekranda aynı anda aynı kayıt açıldı; isteğin hiçbir satırı yazılmadı, yeniden gönderin |
| 429 | | İstek sınırı; `Retry-After` kadar bekleyin |
| 503 | `BUSY` | Sunucu yoğun; aynı `Idempotency-Key` ile yeniden gönderin |

Satır (`errors[].code`): `DUPLICATE`, `ITEM_NOT_FOUND`, `ITEM_FIELDS`, `ITEM_EXISTS`, `ITEM_ARCHIVED`, `ITEM_INVALID`, `EXTERNAL_ID_TAKEN`, `CODE_TAKEN`, `BARCODE_TAKEN`, `CATEGORY_INVALID`, `CATEGORY_AMBIGUOUS`, `TAX_GROUP` (oran KDV grubundan geliyor), `GROUP_NOT_FOUND`, `GROUP_FIELDS`, `GROUP_INVALID` (ekrandaki kural), `GROUP_ARCHIVED`, `GROUP_SOURCE` (seçenekler satış kategorisinden doluyor), `GROUP_IN_USE` (başka grubun koşulunda), `GROUP_LIMIT` (bir üründe en çok 30 seçim grubu), `PRICE_FIELDS`.

## 8. Yazılmayanlar

Çok dilli ad, ek barkod, boy barkodu, görsel, menü bileşeni, kanal fiyatı, ileri tarihli fiyat, seçeneğin KDV oranı, boy çarpanı ve şube fiyatı, ürün başına seçim sınırı, alerjen ve reçete bu uçlardan yazılmaz; ekrandaki değerleri korunur.
