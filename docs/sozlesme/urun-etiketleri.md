# Ürün etiketleri: ekran sözleşmesi

Panel ekranı: Satış kataloğu, "Etiketler" sekmesi, ürün penceresi ve liste süzgeci. Misafir menüsünde (QR, kiosk) süzgeç, aramada etiket adı ve üründe etiket rozeti vardır. Bugünkü ekranlar değişmeden çalışır: etiket açılmadıkça misafir yanıtına yeni alan girmez, `tagIds` göndermeyen kayıt etiketleri silmez. QR menü ayarındaki serbest `tag` metni (ürün satırındaki tek rozet) ayrıdır ve dönmeye devam eder.

Bayrak: `GET /pos/menu` yanıtında `tags` dizisi varsa sunucu destekliyor demektir.

## Uçlar

Hepsi `POS_MANAGE` ister. Liste işletmenin herhangi bir şubesini yöneten kişiye açıktır; yazma için işletmenin tamamında yetki gerekir (`canEdit`). Başka hesap `404`, yetkisiz kişi `403` alır.

| Uç | İş |
|---|---|
| `GET /pos/item-tags?businessId=` | Etiketler, hazır etiketler, sınırlar, diller |
| `POST /pos/item-tags` | Yeni etiket (`201`) |
| `PATCH /pos/item-tags/:id` | Ad, çeviri, grup, hızlı süzgeç, `archived` |
| `PUT /pos/item-tags/order` | `{ "businessId": …, "ids": […] }` sırası |
| `POST /pos/item-tags/:id/items` | `{ "add": […], "remove": […] }`: etiketi birçok ürüne birden ekler, kaldırır; yanıt `{ "added": 2, "removed": 0 }` |
| `POST /pos/menu/items`, `PATCH /pos/menu/items/:id` | `tagIds`: ürünün etiketleri, tam liste, en çok 10 |
| `GET /pos/menu?businessId=&tagId=` | Yalnız o etiketi taşıyan ürünler; ürün satırında `tagIds` |

`GET /pos/item-tags` yanıtı:

```json
{
  "canEdit": true,
  "languages": ["en", "ru", "uz", "pl", "ro", "sr", "nl", "de", "fr", "ar", "es"],
  "limits": { "tags": 100, "perItem": 10, "quick": 3 },
  "tags": [{ "id": "…", "name": "Vegan", "nameI18n": { "en": "Vegan", "es": "Vegano" }, "group": "Beslenme", "groupI18n": { "en": "Dietary" }, "quick": true, "sortOrder": 0, "archived": false, "itemCount": 12 }],
  "presets": [{ "name": "Glutensiz", "nameI18n": { "en": "Gluten-free" }, "group": "Beslenme", "groupI18n": { "en": "Dietary" } }]
}
```

- Hazır etiket kendiliğinden açılmaz. Seçilince `POST` ile `name` ve `group` göndermek yeter; çeviriler (İngilizce, Almanca, Fransızca, İspanyolca, Rusça, Arapça) hazır gelir. İşletmenin yazdığı çeviri hazır olanın yerine geçer.
- `nameI18n` ve `groupI18n` tam listedir. Ad ya da grup değişip çevirisi gönderilmezse eski çevirileri silinir (yalnız harf büyüklüğü değişirse kalır). Ad, grup ve çeviri en çok 40 karakterdir.
- `archived: true` etiketi menüden ve katalogdan düşürür, ürün bağları saklanır; geri alınca ürünleriyle döner. Arada 10 etikete ulaşmış üründe bağ geri gelmez.

## Hatalar

| Kod | Durum |
|---|---|
| `409 POS_TAG_EXISTS` | Aynı adda açık etiket var (büyük, küçük harf farkı sayılmaz) |
| `400 POS_TAG_QUICK_LIMIT` | Üçten çok hızlı süzgeç |
| `400 POS_TAG_LIMIT` | İşletmede 100, üründe 10 etiket sınırı |
| `400 POS_TAG_INVALID` | Etiket bu işletmenin değil ya da arşivde |

## Misafir menüsü (QR, kiosk, uygulama)

Yanıtın kökünde yalnız o menüdeki ürünlerde kullanılan etiketler sırasıyla gelir; hiç yoksa `tags` ve `tagIds` alanları bulunmaz.

```json
{
  "tags": [{ "id": "t1", "name": "Vegan", "names": { "en": "Vegan", "de": "Vegan" }, "quick": true, "group": "Beslenme", "groupNames": { "en": "Dietary" } }],
  "items": [{ "id": "…", "name": "Mercimek çorbası", "tag": "Haftanın ürünü", "tagIds": ["t1"] }]
}
```

- `quick: true` etiketleri menünün üstünde düğme olarak gösterin; seçilince ürünleri `tagIds` ile süzün. Öbürleri süzgeç penceresinde `group` başlığı altında durur.
- Aramada ürün adıyla birlikte etiketin adını ve misafirin dilindeki karşılığını da eşleyin.
- Misafir araması (`guestSearch.ts`): sözcükler her sırada aranır ve hepsi üründe geçmelidir; ad, kategori ve etikette herhangi bir yerde, açıklamada sözcük başında. Adında geçen önce gelir. Hiçbiri tutmazsa dört harf ve üstü sözcükte bir, sekiz harf ve üstünde iki yazım hatası hoş görülür, ekranda "Tam eşleşme yok, benzerleri gösteriliyor." yazar. Alerji ve etiket süzgeci aramadan önce uygulanır.
- Misafirin dilinde çeviri yoksa `name` gösterin.
