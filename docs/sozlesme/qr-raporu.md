# QR menü raporu: ürün süzgeci ve dosya (ekran sözleşmesi)

Sunucu hazır, ekran yapılmadı. Yeni alanlar isteğe bağlıdır; bugünkü ekran aynen çalışır. İzin `POS_MANAGE`, kapsam o şube. Oranlar on bindedir (`7500` = %75).

**Yetenek bayrağı:** `GET /pos/delivery/:branchId/report` yanıtında `items` dizisi varsa süzgeci ve indirme düğmelerini gösterin.

## Rapor

`GET /pos/delivery/:branchId/report?from=2026-11-01&to=2026-11-30&items=<kimlik>,<kimlik>`

- `items`: en çok 100 ürün kimliği, virgülle. Verilmezse bütün ürünler.
- Süzgeç varken `totals.clicks`, `totals.sessions`, `products`, `categories` ve `hours[].clicks` yalnız o ürünleri sayar; `hours[].shareBp` tıklamanın payıdır.
- `totals.opens`, `hours[].opens`, `hours[].occupancyBp` ve görüşler ürüne bağlı değildir, süzgeçle değişmez.
- Seçim listesini süzgeçsiz yanıttaki `products` ile doldurun; her satırda artık `itemId` var. Liste tıklamaya göre azalan sıradadır: "en çok tıklanan 20 ürün" grafiği ilk 20 satırdır.

```json
{ "range": { "from": "2026-11-01", "to": "2026-11-30" }, "items": ["…"],
  "totals": { "opens": 3, "clicks": 4, "sessions": 2, "…": "…" },
  "products": [{ "itemId": "…", "name": "Çay", "category": "Sıcak içecek", "clicks": 3, "views": 2, "bought": 0, "missedBp": 10000 }],
  "categories": [{ "name": "Sıcak içecek", "clicks": 3, "shareBp": 7500 }],
  "hours": [{ "hour": 9, "opens": 2, "clicks": 2, "occupancyBp": null, "shareBp": 5000 }] }
```

## Dosya

`GET /pos/delivery/:branchId/report/export?from=&to=&items=&format=xlsx|csv&table=products|categories|hours`

- Ekrandaki `from`, `to` ve `items` değerlerini aynen gönderin; sayılar raporla aynı yerden yazılır.
- `format` verilmezse `xlsx`. Excel'de `table` verilmezse özet, ürünler, kategoriler ve saatler ayrı sayfadadır. CSV tek tablodur; `table` verilmezse ürünler.
- Yanıt dosyadır, ad `Content-Disposition` başlığındadır. Başlıklar isteğin dilindedir.

## Hatalar

| Kod | Durum |
|---|---|
| `400` | Tarih geçersiz ya da 366 günden uzun, `items` bozuk ya da 100'den çok, `format`/`table` bilinmiyor |
| `403` | İzin yok |
| `404` | Şube ya da ürün bu işletmede yok |

`message` kişinin dilinde gelir, olduğu gibi gösterin.
