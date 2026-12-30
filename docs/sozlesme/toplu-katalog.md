# Toplu katalog işleri, terazi dosyası ve çok satanlar: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekranlar ve eski kasalar aynen çalışır; yeni alanların hepsi isteğe bağlıdır. Fiyatlar kuruştur, zamanlar ISO 8601, `message` kişinin dilindedir. Aksi yazılmadıkça yetki `POS_MANAGE`.

**Yetenek bayrakları** (yoksa sunucu eskidir, bu uçları çağırmayın):

- `GET /pos/menu` yanıtında `bulkMax` varsa 1, 2, 3 ve 6. bölümler açıktır. Değer tek istekteki en çok üründür (5.000). Taşıma, arşivleme, arşivden alma ve toplu fiyat da bu sayıya kadar alır; bayrak yoksa sınır taşıma/arşivde 500, fiyatta 2.000'dir.
- `GET /pos/option-groups` yanıtında `bulkMax` varsa 4 ve 5. bölümler açıktır (tek istekte en çok 200 grup).
- `GET /pos/menu/terminal` yanıtında `topSellingItemIds` varsa 7. bölüm açıktır.

## Ortak kurallar (1 ve 2. bölüm)

**Seçim:** ya `ids` (1-5.000 ürün, tekrarsız) ya `categoryId` (alt kategorileriyle, arşivdekiler hariç). İkisi birden ya da hiçbiri `400 POS_BULK_SELECTION`.

**Ön izleme ve kayıt:** iki uç aynı gövdeyi alır. Ön izlemedeki `changed` değerini kayıtta `expected` olarak geri gönderin; arada katalog değiştiyse hiçbir şey yazılmaz:

```json
{ "statusCode": 409, "code": "POS_BULK_STALE", "expected": 12, "changed": 11, "message": "…" }
```

Ön izlemeyi yenileyip yeniden onay isteyin. **Hepsi ya da hiçbiri:** seçimde bulunamayan (başka hesabın, silinmiş) tek ürün `404`, yetkisiz şube ya da işletme `403` verir ve hiçbir ürün değişmez.

## 1. Seçili ürünleri düzenleme

`POST /pos/menu/items/bulk-edit/preview` ve `POST /pos/menu/items/bulk-edit` → `200`

```json
{ "businessId": "…", "ids": ["…", "…"], "expected": 2,
  "set": { "stationIds": ["…"], "active": false, "description": "Günlük taze", "addGroupIds": ["…"] } }
```

`branchId` kapsamı belirler ve ekranda hep görünmelidir ("Bütün şubeler" ya da "Yalnız Moda").

| `set` alanı | Kapsam | Anlamı |
|---|---|---|
| `active` | işletme | satışta görünür (bütün şubeler) |
| `favorite` | işletme | satış ekranı favorisi |
| `courseNo` | işletme | servis sırası 1-9, `null` kaldırır |
| `description` | işletme | en çok 1.000 karakter; boş ya da `null` kaldırır |
| `stationIds` | işletme | ürünün kendi istasyonları, tam liste; `[]` kategorinin yönlendirmesine döner. Doğrudan yazıcı yönlendirmesi kalır |
| `addGroupIds`, `removeGroupIds` | işletme | seçim grubu ekle (sona) ve çıkar |
| `available` | yalnız `branchId` ile | bu şubede satışta; şubenin fiyatı korunur |
| `branchPrinterIds` | yalnız `branchId` ile | ürünün bu şubedeki doğrudan yazıcıları, tam liste; `[]` istasyonunun ya da kategorisinin yazıcısına döner. Öteki şubelerin yazıcıları ve istasyonlar kalır |
| `hideGroupIds`, `showGroupIds` | yalnız `branchId` ile | ürüne bağlı seçim grubu bu şubede sorulmaz / yeniden sorulur. Bağlı olmayan ürün değişmez |

Son iki satır `GET /pos/menu` yanıtında `branchRouting` varsa gönderilir (göç 20270301286500). Sorulmayan gruplar ürünün `optionGroupHiddenBranches` alanında gelir (`grup → şubeler`). Kasa, QR menü, kiosk ve sipariş kabulü aynı menüyü okur; kesintideki kasa son indirdiği menüyle satar. Zorunlu boy grubu sorulmazsa ürün o şubede kendi fiyatıyla satılır. Koşullu grup, bağlı olduğu grup o şubede sorulmazken açık kalamaz: tek başına kapatma ya da açma ön izlemede de `400 POS_GROUP_CONDITION` alır, ikisi aynı istekte kapatılıp açılır. Şube kopyalanınca seçim yeni şubeye de geçer.

İşletme alanları işletme yetkisi ister (`GET /pos/menu` → `canEditCatalog`). `available` için o şubenin yetkisi yeter.

**Kategoriyi tek şubede kapatma:** `{ "businessId": "…", "categoryId": "…", "branchId": "…", "set": { "available": false } }`. Diğer şubeler etkilenmez, o şubenin kasaları menüyü hemen yeniler. Yalnız şu anki ürünler kapanır; kategoriye sonra eklenen ürün açık gelir. `available: true` tek tek kapatılmış ürünleri de açar: bunu onay metninde söyleyin.

Yanıt (ön izleme ve kayıt aynı):

```json
{ "scope": "BUSINESS", "branchId": null, "selected": 3, "changed": 2, "unchanged": 1,
  "fields": { "stationIds": 2, "active": 2, "description": 1, "addGroupIds": 2 } }
```

`fields` alan başına değişecek ürün sayısıdır. Tek şubede `scope: "BRANCH"` gelir.

| Kod (400) | Ne zaman |
|---|---|
| `POS_BULK_EMPTY` | `set` boş |
| `POS_BULK_SCOPE` | şube alanı şubesiz ya da işletme alanı `branchId` ile |
| `POS_PRINTER_NOT_FOUND` | yazıcı arşivde, etiket yazıcısı ya da başka şubede |
| `POS_STATION_NOT_FOUND` | istasyon arşivde ya da başka işletmede |
| `POS_OPTIONS_INVALID` | grup bulunamadı/arşivde, menü ürününe grup, aynı grup iki listede |
| `POS_GROUP_CONDITION` | çıkarılan grubun seçeneğine başka grubun koşulu bağlı; `message` ürünü söyler |

## 2. Şube farklarını merkeze döndürme

`POST /pos/menu/items/branch-reset/preview` ve `POST /pos/menu/items/branch-reset` → `200`

```json
{ "businessId": "…", "ids": ["…"], "branchIds": ["…"], "parts": ["PRICE", "AVAILABLE"], "reason": "Merkez fiyatı", "expected": 3 }
```

- `branchIds` verilmezse bütün açık şubeler; biri bile yetki dışıysa `403`. `parts` verilmezse ikisi de. `reason` (en çok 200 karakter) fiyat geçmişine yazılır.
- Kanal fiyatlarına, personel puanına ve bekleyen ileri tarihli fiyatlara dokunulmaz.
- Fiyat versiyonu açık olsa da dönüş hemen geçerlidir; bunu ekranda belirtin.
- Tek istekte en çok 50.000 ürün × şube farkı (`400 POS_BULK_TOO_LARGE`).

```json
{ "selected": 3, "unchangedItems": 1, "items": 2, "changed": 3, "cells": 3, "prices": 2, "availability": 2,
  "branches": [ { "id": "…", "name": "Moda", "cells": 2 } ], "batchId": "…" }
```

`changed` (= `cells`) ürün × şube sayısıdır, `expected` buna bakar. `prices` ve `availability` dönen fiyat ve satış durumu sayısıdır. Ön izlemede `batchId: null`.

**Geri alma:** `GET /pos/menu/branch-resets/last?businessId=` → `{ "batch": { "id", "reason", "createdByName", "createdAt", "items", "cells", "prices", "availability", "branchIds" } | null }`; yalnız bütün şubelerini yönettiğiniz son dönüş gelir. `POST /pos/menu/branch-resets/:id/undo` → `{ "prices": 2, "availability": 2, "skipped": ["Latte"] }`. `skipped`: dönüşten sonra fiyatı elle değişmiş, dokunulmayan ürünler; gösterin. `400 POS_BATCH_UNDONE` zaten geri alınmış, `400 POS_BATCH_NOT_LATEST` aynı şubede daha yeni bir dönüş var. Bu kayıtlar `GET /pos/menu/price-batches/last` yanıtına girmez.

## 3. Toplu zam ön izlemesi

`POST /pos/menu/items/bulk/preview`, gövde `PUT /pos/menu/items/bulk` ile aynı. Yazmaz; aynı denetim hataları ve aynı sayılar döner (`updated`, `scheduled`, `unchanged`, versiyon açıksa `priceDraft` ve `drafted`), ayrıca:

```json
{ "updated": 40, "scheduled": 0, "unchanged": 2, "batchId": null, "recentDays": 7,
  "recentIncreases": [ { "itemId": "…", "name": "Latte", "branchId": null, "oldPrice": 9000, "newPrice": 9500,
    "changedAt": "2027-03-01T08:12:00.000Z", "changedByName": "Ayşe Yılmaz" } ] }
```

`recentIncreases` fiyatı değişecek ürünlerden son 7 günde net artmış olanlardır (geri alınan zam girmez). Uyarı olarak tarihiyle gösterin; **kaydı engellemeyin**. Aynı iki alan `POST /pos/menu/price-import` ön izlemesinde (`dryRun: true`) de gelir; orada `branchId` doluysa o şubenin kendi fiyatı artmıştır.

## 4. Seçim gruplarını topluca düzenleme

`POST /pos/option-groups/bulk` → `200` (işletme yetkisi)

```json
{ "businessId": "…", "ids": ["…", "…"], "reorder": true, "set": { "maxSelect": 1, "paused": false } }
```

- `set`: `minSelect` (0-50), `maxSelect` (1-50, `null` sınırsız), `allowRepeat`, `prompt` (en çok 120, `null` kaldırır), `paused`, `archived`. Yalnız gönderilen değişir.
- `reorder: true`: seçilenler `ids` sırasıyla, listede şimdi durdukları yerlere dizilir; seçilmeyenlerin yeri değişmez. `set` ile birlikte ya da tek başına gönderilir.
- Yanıt: `{ "selected": 2, "changed": 2, "unchanged": 0, "moved": 2 }`.
- Bir grup kurala uymazsa hiçbiri değişmez: `400 POS_OPTIONS_INVALID` yanıtında `groupId` ve `groupName` engelleyen grubu söyler. Bulunamayan grup `404`, değişiklik yoksa `400 POS_BULK_EMPTY`.

## 5. Stok seçeneğini ekleme ve kaldırma

`POST /pos/option-groups/from-stock` gövdesine isteğe bağlı `removeItemIds` (en çok 5.000) eklendi; `itemIds` boş olabilir. Ekleme ve kaldırma birlikte uygulanır ya da hiç uygulanmaz.

```json
{ "businessId": "…", "stockProductId": "…", "quantity": 30, "unitId": "…", "priceDelta": 1500,
  "groupId": "…", "optionName": "Ekstra cheddar", "itemIds": ["…"], "removeItemIds": ["…"] }
```

Yanıt: `{ "groupId", "optionId", "saleKey", "items", "linked", "recipesCreated", "added": 1, "removed": 1 }`. `added` seçeneği yeni kazanan, `removed` kaybeden ürün sayısıdır; zaten öyle olan sayılmaz. Yalnız kaldırmada seçeneğin fiyatı değişmez; grup ya da seçenek bulunamazsa `groupId`/`optionId`/`saleKey` `null`, sayılar 0 gelir.

Kaldırılan seçenek o üründe gizlenir (gruptaki son görünür seçenekse grup üründen çıkar), stok satırı ürünün reçetesinden silinir. Aynı ürün iki listede ya da zorunlu grupta yeterli seçenek kalmıyorsa `400 POS_OPTIONS_INVALID`; başka grubun koşulu bağlıysa `400 POS_GROUP_CONDITION`.

## 6. Terazi dosyası

`GET /pos/menu/scale-export?branchId=&format=csv|xlsx|json&prefix=27|28|29` (o şubenin yetkisi)

- Varsayılan `csv` ve `27`. `prefix` terazinin etiket önekidir: 27 ve 29 gram, 28 tutar basar (etikete en çok 999,99 TL sığar).
- Dosya sütunları: `Kod` (5 hane, baştaki sıfırlarla), `Ürün`, `Kg fiyatı (TL)`; başlıklar kişinin dilinde. Fiyat şubenin geçerli fiyatıdır, kanal fiyatı değildir. Belirli bir terazi markasının özel biçimi değildir.
- Dosyaya giremeyen ürün sayısı `X-Skipped-Items` başlığındadır. İndirmeden önce `format=json` ile listeyi gösterin:

```json
{ "branchId": "…", "branchName": "Moda", "prefix": "27",
  "items": [ { "itemId": "…", "code": "00012", "name": "Beyaz peynir", "pricePerKg": 45000 } ],
  "skipped": [ { "itemId": "…", "name": "Lor", "reason": "CODE_TAKEN", "takenBy": "Beyaz peynir" } ] }
```

`reason`: `NO_CODE` 1-5 haneli sayısal kısa kod ya da önekle başlayan barkod yok · `CODE_TAKEN` kod kasada `takenBy` ürününü buluyor · `OPEN_PRICE` açık fiyatlı ürün.

## 7. Kasada çok satanlar

`GET /pos/menu/terminal` yanıtına `topSellingItemIds: ["…"]` eklendi: şubenin dün biten son 30 gününde en çok satan, şu an satılabilen en çok 12 ürün, çoktan aza. Tükenen ve şubede kapalı ürün girmez. Adet ve ciro gelmez. Sıra gün içinde satışla değişmez; satış yoksa `[]`, sekmeyi gizleyin. Kimlikler aynı yanıttaki `items` içindedir.
