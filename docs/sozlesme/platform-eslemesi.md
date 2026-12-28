# Platform ürün ve seçenek eşlemesi: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Platformdaki ürün ve seçenek kodları kataloğa bağlanır; bugünkü bağlantı ekranındaki ürün listesi aynen çalışır.

Yetenek bayrağı: `GET /pos/delivery/:branchId` → `acceptsMappingEditor: true`. İzin: `POS_MANAGE`, şubeyi kapsamalı. Seçenek kodları aynı yanıtta `platforms[].optionMappings` olarak da gelir.

## Liste: `GET /pos/delivery/:branchId/mappings/:platform`

Süzgeçler (hepsi isteğe bağlı): `status=mapped|unmapped`, `kind=ITEM|OPTION`, `q` (ürün, seçenek, grup adı ya da kod; harf farkı aranmaz).

```json
{ "platform": "GETIR", "counts": { "mapped": 41, "unmapped": 3 },
  "items": [{ "kind": "OPTION", "id": "uuid", "name": "Acılı", "group": "Acı", "codes": ["S-1", "S-9"] }],
  "stale": [{ "kind": "ITEM", "code": "G-7" }] }
```

- `counts` süzgeçten etkilenmez. Bir ürüne ya da seçeneğe birden çok kod bağlanabilir; bir kod tek hedefe gider.
- `stale`: hedefi satıştan kalkmış kodlar. Bu kodla gelen sipariş alınmaz, kişi yeni ürün seçmelidir.
- Ürün kodu ile seçenek kodu ayrı alandır; aynı kod ikisinde de bulunabilir.

## Kaydetme: `PUT /pos/delivery/:branchId/mappings/:platform`

```json
{ "set": [{ "code": "G-2", "itemId": "uuid" }, { "code": "S-9", "optionId": "uuid" }, { "code": "G-7" }, { "code": "S-3", "option": true }] }
```

Yanıt: `{ "added": 2, "moved": 0, "removed": 2, "unchanged": 0 }`

- Yalnız gönderilen kodlar değişir. Hedefsiz satır kodu kaldırır; seçenek koduysa `option: true` gerekir.
- "Aynı seçimi benzerlere uygula" için aynı hedefi, benzer satırların kodlarıyla tek istekte gönderin (aşağıdaki `alike`).
- En çok 500 satır. Biri geçersizse hiçbiri yazılmaz (`400`): bilinmeyen ürün ya da seçenek, yinelenen kod, tek satırda iki hedef. Bir platformda en çok 500 ürün ve 1000 seçenek kodu olur.
- Platform bağlantısı kayıtlı olmalıdır (`400`). Değişen eşleme, bağlantı denemesinin yeniden yapılmasını ister; bugünkü ekranda da böyledir.
- Bağlantı ekranının `POST /platform` isteği ürün kodlarının tamamını yazar, seçenek kodlarına dokunmaz.
- İşlem kaydı: `pos.channel_mapping`; kodun eski ve yeni ürünü görünür.

## Adla öneri: `POST /pos/delivery/:branchId/mappings/:platform/suggest`

Platform panelinden alınan ürün listesini (dosya ya da yapıştırma) ekran okur ve gönderir; en çok 500 satır. Hiçbir şey kaydedilmez.

```json
{ "rows": [{ "code": "P-1", "name": "KIYMALI PİDE" }, { "code": "P-4", "name": "Acılı", "option": true }] }
```

```json
{ "platform": "GETIR", "rows": [{ "code": "P-1", "name": "KIYMALI PİDE", "option": false, "match": "EXACT",
  "target": { "kind": "ITEM", "id": "uuid", "name": "Kıymalı Pide", "group": null }, "candidates": [], "alike": ["P-8"] }] }
```

| `match` | Anlamı |
|---|---|
| `MAPPED` | Kod zaten bağlı; `target` bugünkü hedefidir |
| `EXACT` | Ad aynı (büyük küçük harf, Türkçe harf ve noktalama farkı sayılmaz) ve tek |
| `CLOSE` | Ad benziyor. `target` boşsa birden çok ürün aynı derecede uyuyor; `candidates` içinden seçtirin |
| `NONE` | Benzeri yok |

`alike` listede aynı adı taşıyan öteki kodlardır. `EXACT` satırlar seçili gelebilir, `CLOSE` satırlar kişinin onayını bekler.

## Sipariş gelince

Seçenek platform koduyla gelirse bizim seçeneğe çevrilir (köprü: `apps/api/src/pos/delivery/BRIDGE.md`). Eşlenmemiş kod siparişi durdurur; hata ve istek kaydı kodu söyler: "Platform seçenek kodunu katalogla eşleyin: SOS".

Platformun menüsünü kendiliğinden çekme yoktur: köprü sözleşmesinde menü okuma ucu bulunmuyor. Gerçek platform hesabıyla denenmedi.
