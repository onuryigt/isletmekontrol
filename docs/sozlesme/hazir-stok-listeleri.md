# Hazır stok listeleri, üst grup ve toplu talep izni (ekran sözleşmesi)

Sunucu hazır, ekran yapılmadı. Yeni alanların hepsi isteğe bağlıdır; göndermeyen ekran ve kesintideki eski cihaz bugünkü gibi çalışır. Tutarlar kuruş, miktarlar ondalıklı sayıdır.

**Yetenek bayrakları** (yoksa sunucu eskidir, o bölümü göstermeyin):

| Bölüm | Bayrak |
|---|---|
| 1. Hazır listeler | `GET /stock/product-lists?businessId=` `200` döner (eski sunucuda `404`); kökte `maxLines` |
| 2. Üst grup | `GET /stock/categories` kökünde `maxDepth` |
| 3. Toplu talep izni | `GET /stock/products` kökünde `bulkMax` |

Ortak hatalar: başka hesabın kaydı `404`, yetki alanı dışı `403`, geçersiz ya da bilinmeyen alan `400`. `message` kişinin dilinde gelir, olduğu gibi gösterin. `STOCK` modülü kapalıysa `403 MODULE_DISABLED`.

## 1. Hazır listeler

Liste işletmenindir, satır sırası anlamlıdır. Stok ya da üretim izinlerinden biri okumaya yeter; yazmak için işletmenin tamamını kapsayan `STOCK_MANAGE` gerekir. Düğmeleri `canManage` ile gösterin.

| Uç | Yanıt |
|---|---|
| `GET /stock/product-lists?businessId=&includeArchived=true` | `{ canManage, maxLines: 200, items: [{ id, name, note, productCount, archived, updatedByName, updatedAt }] }` |
| `GET /stock/product-lists/:id?warehouseId=` | `200` liste |
| `POST /stock/product-lists` | `201` liste |
| `PUT /stock/product-lists/:id` | `200` liste |
| `POST /stock/product-lists/:id/archive`, `.../restore` | `200` liste |

İstek (`PUT` gövdesinde `businessId` olmaz):

```json
{ "businessId": "…", "name": "Haftalık bar", "note": "Pazartesi sabahı",
  "lines": [ { "productId": "…", "quantity": 500, "unitId": "…" }, { "productId": "…" } ] }
```

- `name` 1-60, `note` en çok 300 karakter (`null` siler, gönderilmezse kalır). `lines` 1-200 satır, aynı ürün bir kez. Sıra dizinin sırasıdır.
- `quantity` önerilen miktardır, boş olabilir. `unitId` verilmezse ürünün stok birimi; birim ürünle aynı aileden olmalı.
- `PUT` satırların **tamamını** değiştirir. Son yazan kazanır.

Yanıt:

```json
{ "id": "…", "businessId": "…", "name": "Haftalık bar", "note": null, "archived": false, "canManage": true,
  "updatedByName": "Ayşe", "updatedAt": "…",
  "lines": [ { "productId": "…", "productName": "Elma suyu", "productCode": "ST000005", "categoryId": "…", "categoryName": "Bar",
    "unitId": "…", "unit": "g", "quantity": 500, "stockUnitId": "…", "stockUnit": "kg", "displayUnitId": null,
    "requestable": true, "trackLots": false, "onHand": 50 } ],
  "hiddenProducts": [ { "productId": "…", "productName": "Cin" } ] }
```

- Arşivli ürün `lines` içinde gelmez; `hiddenProducts` yalnız düzenleme ekranında bilgi içindir ("1 ürün arşivde"). `PUT` ile göndermeyin (`400`); sunucu yerini korur, arşivden çıkınca listeye döner.
- `onHand` seçili depodaki miktardır, `stockUnit` birimiyledir. `warehouseId` verilmediyse ya da kişinin o şubede `STOCK_VIEW` izni yoksa `null`; sıfır yazmayın.
- Ürünün birimi sonradan başka aileye geçtiyse `quantity: null` ve stok birimi gelir.

Hatalar: `409` aynı adlı açık liste var (geri almada da) · `400` arşivli ürün, iki kez yazılmış ürün, uymayan birim, arşivli listeyi düzenleme, işletmede 100'den çok liste.

### Doldurma

**Sayım:** `POST /stock/counts` gövdesine `productListId` ekleyin. Kart yalnız listedeki ürünlerle, listenin sırasıyla açılır.

```json
{ "warehouseIds": ["…"], "productListId": "…", "dryRun": false }
```

`productIds` ya da `categoryIds` ile birlikte verilmez (`400`). Depolar listenin işletmesinden olmalı (`400`). O gün açık kart varsa eksik ürünler ona eklenir (`results[].outcome`: `ADDED`, `ALREADY`, `CREATED`; `productIds` ile aynı). Bütün ürünler arşivdeyse `400`.

`GET /stock/counts/:id` artık `productList: { id, name } | null` ve satırlarda `sortOrder: number | null` taşır. **`lines` doğru sırada gelir**: `productList` doluysa kategoriye göre yeniden sıralamayın ya da gruplamayın; sonradan eklenen ürünler sondadır. Dosya aynı sırayı kullanır.

**Sipariş ve transfer:** listeyi (kaynak deponun `warehouseId`'siyle) okuyup formu `lines` ile doldurun, sonra bugünkü uca `productId`, `unitId`, `quantity` gönderin. Kayıt sırayı korur.

| Form | Uç |
|---|---|
| Satın alma siparişi | `POST /purchasing/orders` |
| Satın alma talebi | `POST /purchasing/requests` |
| Şube ürün talebi | `POST /stock/product-requests` (yalnız `requestable: true` satırlar; liste tedarik eden deponun işletmesinden olmalı) |
| Transfer | `POST /stock/transfers` |

`quantity` boş gelen satırda miktarı kişi yazar; boş bırakılan satırı göndermeyin (bu uçlarda miktar zorunludur). Formda dolu satır varsa listeyi eklemeden önce sorun, aynı ürünü ikinci kez eklemeyin.

## 2. Kademeli stok grubu

Stok kategorisi bir üst gruba bağlanabilir, en çok 4 basamak (`maxDepth`). Yetki kategori yazmayla aynıdır (işletme kapsamlı `STOCK_MANAGE`).

- `POST /stock/categories`: isteğe bağlı `parentId`. Boşsa en üstte.
- `PATCH /stock/categories/:id`: `parentId` gönderilmezse değişmez, `null` en üste çıkarır.

```json
{ "businessId": "…", "name": "Tavuk", "parentId": "…" }
```

`GET /stock/categories` satırları: `parentId`, `depth` (1 en üst), `productCount` (yalnız kendi ürünleri, eskisi gibi) ve `totalProductCount` (altındakiler dahil). Dizi eski sırasıyla gelir; ağacı `parentId` ile kurun.

| Yanıt | Durum |
|---|---|
| `400 STOCK_GROUP_CYCLE` | Grup kendisinin ya da altındaki bir grubun altına alınıyor |
| `400 STOCK_GROUP_DEPTH` | 4 basamak aşılıyor (taşınan grubun altındakiler sayılır) |
| `400` | Üst grup başka işletmenin ya da arşivde |
| `409` | Altında açık grup varken arşivleme; üst grubu arşivdeyken geri alma |

**Süzgeç:** `categoryId` artık altındaki grupları da kapsar: `/stock/products`, `/stock/levels`, `/stock/levels/matrix`, `/stock/levels/critical`, `/stock/consumption`, `/stock/usage`, `/purchasing/yearly` ve bunların dosyaları. `POST /stock/counts` içindeki `categoryIds` de öyle. Altında grup olmayan kategoride sonuç eskisiyle aynıdır.

**Toplamlar:** üst grubun değeri altındakileri kapsar; bu satırları birbirine eklemeyin, genel toplam `total` alanındadır. Yalnız satırı olan gruplar gelir, alt grup üstünün hemen ardındadır (`depth` ile girintileyin).

- `GET /stock/levels` → `categoryTotals: [{ id, name, parentId, depth, count, criticalCount, stockValue, unpricedCount }]`
- `GET /stock/consumption` → `categoryTotals: [{ id, name, parentId, depth, products, consumptionValue, purchaseValue, closingValue, unpricedCount }]` (`unpricedCount`: fiyatı eksik ürün sayısı)
- `GET /purchasing/yearly` → `categoryTotals: [{ id, name, parentId, depth, months: [12 tutar], total, unpricedCount }]`. Eski `categories` alanı değişmedi: her ürün yalnız kendi grubunda.

`unpricedCount` 0'dan büyükse toplam eksiktir, yanında belirtin. Birimler farklı olduğundan miktar toplanmaz.

Ürün listesi, stok durumu, şube matrisi ve kritik stok yanıtlarındaki `categories` öğeleri de `parentId` taşır.

## 3. Seçili kartları talebe açma ve kapama

`POST /stock/products/bulk-requestable` → `200` (`STOCK_MANAGE`, kartların her işletmesinin tamamında)

```json
{ "ids": ["…", "…"], "requestable": true }
```

```json
{ "requestable": true, "selected": 2, "changed": 1 }
```

`ids` 1-1.000 (`bulkMax`), tekrarsız. Zaten istenen durumda olan kart `changed` sayılmaz. **Hepsi ya da hiçbiri:** bulunmayan ya da başka hesabın kartı `404`, yetki dışı işletmenin kartı `403`, arşivli kart `409` (iletide ürünün adı) verir ve hiçbir kart değişmez. Aynı isteği yinelemek zararsızdır.
