# Sektöre göre örnek menü (ekran sözleşmesi)

Sunucu ve katalog ekranı hazır. İşletmenin tamamını kapsayan `POS_MANAGE` gerekir. Para kuruştur. `POS` modülü kapalıysa `403 MODULE_DISABLED`.

**Yetenek bayrağı:** `GET /pos/menu/samples` `200` dönüyorsa bölümü gösterin (eski sunucuda `404`).

## 1. Sektör seçimi

`GET /pos/menu/samples?businessId=`

```json
{ "suggested": "CAFE",
  "sectors": [{ "key": "CAFE", "name": "Kafe", "items": 24, "categories": ["Kahveler", "Soğuk Kahveler"] }] }
```

Sektörler: `CAFE`, `RESTAURANT`, `KEBAB`, `PIZZERIA`, `BURGER`, `SEAFOOD`, `BREAKFAST`, `BAKERY`. `name` isteğin dilindedir. `suggested` işletme kartındaki sektörden çıkar; `null` olabilir, seçimi kişi yapar.

## 2. Önizleme ve onay

`POST /pos/menu/samples/import`; önce `dryRun: true`, onayda aynı gövde `dryRun: false`.

```json
{ "businessId": "…", "sector": "CAFE", "dryRun": true,
  "items": [{ "key": "latte", "price": 9500 }, { "key": "tea" }] }
```

- `items` isteğe bağlıdır; verilmezse örneğin tamamı. Kişi önizlemede satır çıkarır ve fiyat yazarsa kalanları gönderin. `price` 0-100000000.
- Örnekte fiyat, alerjen ve kalori yoktur; ürün adları Türkçe açılır, `nameI18n` en, de, fr, ru, ar dillerini taşır. KDV %10 yazılır; ürün kartından değişir.

```json
{ "sector": "CAFE", "summary": { "create": 1, "exists": 1, "errors": 0, "newCategories": 1 }, "created": 0, "categoriesCreated": 0,
  "rows": [
    { "key": "latte", "name": "Latte", "nameI18n": { "en": "Latte" }, "category": "Kahveler", "newCategory": false,
      "status": "exists", "message": "\"Latte\" zaten katalogda; dokunulmaz.", "price": 9500, "itemId": null },
    { "key": "tea", "name": "Çay", "nameI18n": { "en": "Tea" }, "category": "Sıcak İçecekler", "newCategory": true,
      "status": "create", "message": null, "price": null, "itemId": null } ] }
```

- `status`: `create` eklenecek, `exists` aynı adlı ürün var, `error` eklenemez (arşivde aynı ürün var ya da kategori adı belirsiz; nedeni `message`). Yalnız `create` satırları yazılır.
- Onay yanıtında eklenen satırların `itemId` değeri dolar. İsteği yinelemek güvenlidir: ikinci kez eklenmez.
- `clientRequestId` (uuid, isteğe bağlı): yanıtı kaybolan onay aynı kimlik ve gövdeyle yinelenirse ilk istekte eklenenler yine `create` ve `itemId` ile döner, `duplicate: true` olur. Başkasının açtığı aynı adlı ürün `exists` kalır.
- Var olan ürün ve kategori değişmez. Aynı adlı kategori varsa ürün ona bağlanır.

## 3. Taslağı satışa açma

Taslak, satışa kapalı üründür (`active: false`); kasada, QR menüde ve kioskta görünmez, yalnız taslağı olan kategori kasada sekme açmaz. Katalogda (`GET /pos/menu`) `active: false` ile listelenir.

- Tek ürün: `PATCH /pos/menu/items/:id` `{ "price": 9500, "active": true }`.
- Toplu: `POST /pos/menu/items/bulk-edit` ile `active: true`.
- Fiyatsız eklenen ürünün fiyatı `0`dır ve sunucu 0 fiyatlı ürünü satışa açmayı engellemez. Ekran, fiyatı 0 olan taslağı açmadan önce fiyat istemelidir.

## Hatalar

| Kod | Durum |
|---|---|
| `400` | Sektör ya da `key` bilinmiyor, `items` boş ya da yinelenen, `price` aralık dışı, `dryRun` yok |
| `403` | İşletmenin tamamında `POS_MANAGE` yok |
| `404` | İşletme yok ya da arşivde |

`message` kişinin dilinde gelir, olduğu gibi gösterin.
