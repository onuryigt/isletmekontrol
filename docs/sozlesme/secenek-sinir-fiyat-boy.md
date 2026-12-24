# Seçenekte ürün başına sınır, şube fiyatı, KDV ve boy çarpanı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni alanların hepsi isteğe bağlıdır; bugünkü ekranlar ve eski kasalar aynen çalışır, alanlar boşken tutar değişmez. Fiyatlar kuruş ve KDV dahildir, oranlar on bindedir (2000 = %20), `message` kişinin dilindedir. Aksi yazılmadıkça yetki işletmede `POS_MANAGE`.

**Yetenek bayrakları** (`GET /pos/option-groups?businessId=…`; yoksa sunucu eskidir, o bölümü göstermeyin):

| Alan | Açtığı bölüm |
|---|---|
| `itemLimitMax: 50` | 2. Ürün başına en az / en çok seçim; değer girilebilecek en büyük sayıdır |
| `optionBranchPrices: true` | 3. Şube fiyatı ve seçenek KDV'si |
| `multiplierMax: 20` | 4. Boy çarpanı; değer en büyük çarpandır |

## 1. Ürün başına 30 grup sınırı

Bir üründe en çok 30 seçim grubu olur. Kural artık grup bağlayan bütün yollarda aynıdır: ürün formu, `POST /pos/menu/items/bulk-edit` (`addGroupIds`), grubun kendi formu (`PATCH /pos/option-groups/:id` → `itemIds`) ve stoktan seçenek ekleme.

```json
{ "statusCode": 400, "code": "POS_GROUP_LIMIT", "message": "Kebap: bir üründe en çok 30 seçim grubu olabilir." }
```

Toplu işte tek ürün sınırı aşarsa hiçbir ürün değişmez. Sınırı önceden aşmış üründen grup çıkarmak serbesttir.

## 2. Aynı grup, üründe farklı sınır

`PUT /pos/menu/items/:id/option-groups`

```json
{ "groupIds": ["sos", "boy"],
  "limits": [{ "groupId": "sos", "minSelect": 1, "maxSelect": 1 }] }
```

- `minSelect` 0-50, `maxSelect` 1-50. `null` ya da verilmeyen taraf grubun kendi sınırıdır.
- `limits` hiç gönderilmezse kayıtlı sınırlar korunur; gönderilirse tam listedir, listede olmayan grup kendi sınırına döner (`[]` hepsini kaldırır).
- "Sınırsız" grup üründe sınırlanabilir. Sınırlı grubu üründe sınırsız yapmak yoktur; 50 yazın.
- Boy (porsiyon) grubunda sınır verilmez, tek seçimdir.

Okuma: `GET /pos/menu` ürününde `optionGroupLimits: { "<grup>": { "minSelect": 1, "maxSelect": 1 } }` (yalnız sınırı olan grup). `GET /pos/option-groups` → `items[]` içinde aynı sayılar `minSelect` / `maxSelect` olarak gelir.

Yanlış sınır `400 POS_OPTIONS_INVALID` verir: en az en çoktan büyük, ürüne bağlı olmayan ya da iki kez yazılmış grup, açık seçenek sayısı en aza yetmiyor. Grup düzenlenince de ürünlerin kendi sınırları denetlenir, mesaj ürünü adıyla söyler.

Satışta sınırı sunucu uygular: `400 POS_OPTION_REQUIRED` (`groups: [{ groupId, name, min }]`) ve `400 POS_OPTION_TOO_MANY` (`groupId`). Kural kasa, kesinti kuyruğu, QR, kiosk, paket ve panel satışında aynıdır.

## 3. Seçeneğin şube fiyatı ve KDV oranı

### Şube fiyatı

`GET /pos/option-groups/:id/branch-prices` → kişinin yetkili olduğu şubeler. Şube müdürü de görür.

```json
{ "groupId": "…", "name": "Yanında", "kind": "OPTION",
  "branches": [{ "id": "…", "name": "Moda" }],
  "options": [{ "id": "…", "name": "Şarap", "priceDelta": 12000,
    "branchPrices": [{ "branchId": "…", "priceDelta": 15000, "updatedByName": "Mine", "updatedAt": "2027-03-01T10:00:00.000Z" }] }] }
```

`PUT /pos/option-groups/:id/branches/:branchId/prices` (o şubenin yetkisi yeter, 1-60 satır)

```json
{ "prices": [{ "optionId": "…", "priceDelta": 15000 }, { "optionId": "…", "priceDelta": null }] }
```

Yanıt `{ "groupId", "branchId", "changed": 2, "prices": [{ "optionId", "priceDelta" }] }`; `prices` şubenin bütün kendi fiyatlarıdır. Yalnız gönderilen seçenek değişir, `null` merkez fiyatına döndürür. Şubenin kasaları menüyü hemen yeniler. Merkez fiyatı değişince şubenin kendi fiyatı kalır: merkez formunda `branchPrices` dolu seçeneği işaretleyin.

Öncelik: kanal fiyatı (paket, QR), yoksa şube fiyatı, yoksa merkez fiyatı. Eksi fark yalnız boyda girilir. Açık bir şubede eksi farkı olan boy grubu seçeneğe çevrilemez; kapatılmış şubenin eksi farkı çevrilirken silinir. "Şube fiyatlarını merkeze döndür" ürün işi seçenek fiyatına dokunmaz.

| Durum | Ne zaman |
|---|---|
| `400 POS_OPTIONS_INVALID` | gruba ait olmayan ya da iki kez yazılan seçenek, seçenekte eksi fiyat |
| `403` | bu şubede yetki yok |
| `404` | grup ya da şube bu işletmede yok |

### Ayrı KDV

`POST /pos/option-groups` ve `PATCH /pos/option-groups/:id` → `options[].taxRateBp` (0-10000). `null` ürünün oranıdır, gönderilmezse değişmez. Boyda verilemez (`400 POS_OPTIONS_INVALID`); fiyatı ürünün fiyatına katılır.

Fişte, satış kaydında, iadede ve yazar kasa belgesinde seçenek kendi oranıyla ayrı satırdır. Oranın departmanı tanımlı değilse yazar kasaya gönderim `422 FISCAL_DEPARTMENT` verir: oran seçilirken KDV gruplarındaki oranları önerin. Oran sayı olarak saklanır; KDV grubunun ileri tarihli değişikliği seçeneği değiştirmez, seçenekte ayrıca güncellenir.

## 4. Boy çarpanı (1,5 porsiyon)

Boy grubunun seçeneğinde `multiplier` (0,001-20, en çok 3 ondalık). `null` çarpanı kaldırır, gönderilmezse değişmez.

```json
{ "businessId": "…", "name": "Porsiyon", "kind": "PORTION", "minSelect": 1, "maxSelect": 1,
  "options": [{ "name": "Tek", "isDefault": true }, { "name": "1,5 porsiyon", "multiplier": 1.5 }, { "name": "Duble", "multiplier": 2, "priceDelta": -5000 }] }
```

- **Fiyat:** ürünün o şube ve kanaldaki fiyatı × çarpan, yarım kuruş yukarı yuvarlanır, üstüne varsa `priceDelta` (şube ya da kanal fiyatı da bu farkı değiştirir) eklenir. 300,01 TL × 1,5 = 450,02 TL.
- **Stok:** ürünün reçetesi o kadar katlanır; ikram ve personel maliyeti, zayi, iade ve maliyet raporları aynı katsayıyla hesaplanır. Boyun kendi stok malzemesi varsa bir kez **ayrıca** düşer: çarpan yazılan boya reçetenin tamamını girmeyin, ekranda uyarın.
- Ayrı satılan seçenekler (ek peynir) katlanmaz, kendi adediyle düşer.
- Raporlarda satış adedi 1 kalır, çarpan yalnız tüketim ve maliyete girer. Satışla karşılaştırılan ürün sayımında 1,5 porsiyon 1,5 adet beklenir.
- Reçetenin satış fiyatı elle girilmediyse son satıştan bulunur; 1,5 porsiyonun fiyatı bir porsiyona indirilir, kâr oranı böyle hesaplanır.
- Üründe iki boy grubu varsa farklar toplanır: 1,5 ve 0,5 birlikte 1 porsiyondur. Toplam sıfırın altına inerse `400 POS_OPTION_INVALID`.
- Menü (set) içindeki ürünün boyu menü fiyatını değiştirmez, yalnız payı ve tüketimi etkiler.
- Seçenek grubunda çarpan `400 POS_OPTIONS_INVALID`. Boy grubu seçenek grubuna çevrilince çarpan silinir.

Adisyon satırında `portion: 1.5` gelir (yalnız 1'den farklıysa; menüde bileşen satırında). Satır fiyatı zaten katlanmıştır, yeniden çarpmayın.

## 5. Satış ekranı: `GET /pos/menu/terminal`

Sınırı ya da çarpanı ürüne göre değişen grup pakete ürüne özgü bir kopyayla girer; eski kasa kuralı bilmeden doğru sınır ve fiyatla çalışır:

```json
{ "id": "3f…~x30001", "baseGroupId": "3f…", "kind": "PORTION",
  "options": [{ "id": "…", "name": "Tek", "priceDelta": 0 }, { "id": "…", "name": "1,5 porsiyon", "priceDelta": 15001, "multiplier": 1.5 }] }
```

- `priceDelta` bu ürün için hazır farktır: birim fiyat = ürün fiyatı + `priceDelta`. `multiplier` yalnız gösterim içindir.
- Seçeneğin kendi oranı varsa `taxRateBp` gelir.
- Kimliği ayrıştırmayın, saklamayın. Satışa bugünkü gibi yalnız `optionId` gönderilir.
- "Tükendi" listesi gibi grupları tek tek gösteren yerlerde aynı `baseGroupId`yi bir kez gösterin; seçenek kimlikleri aynıdır.
- Kesintide eski paketle alınan sipariş sunucunun o anki sınırı ve fiyatıyla işlenir. Arada sınır daraldıysa, grubun kendi sınırı değişince olduğu gibi reddedilir.

Grup kopyası (`POST /pos/option-groups/:id/copy`) KDV, çarpan ve şube fiyatlarını; şube kopyası seçeneğin şube fiyatlarını (`optionPrices` sayısı) taşır.
