# QR menü raporu: ürün süzgeci ve dosya (ekran sözleşmesi)

Sunucu ve ekran hazır. Yeni alanlar isteğe bağlıdır; bugünkü ekran aynen çalışır. İzin `POS_MANAGE`, kapsam o şube. Oranlar on bindedir (`7500` = %75).

**Yetenek bayrağı:** `GET /pos/delivery/:branchId/report` yanıtında `items` dizisi varsa süzgeci ve indirme düğmelerini gösterin.

## Rapor

`GET /pos/delivery/:branchId/report?from=2026-11-01&to=2026-11-30&items=<kimlik>,<kimlik>`

- `items`: en çok 100 ürün kimliği, virgülle. Verilmezse bütün ürünler.
- Süzgeç varken `totals.clicks`, `totals.sessions`, `products`, `categories` ve `hours[].clicks` yalnız o ürünleri sayar; `hours[].shareBp` tıklamanın payıdır.
- `totals.opens`, `hours[].opens`, `hours[].occupancyBp` ve görüşler ürüne bağlı değildir, süzgeçle değişmez.
- Seçim listesini süzgeçsiz yanıttaki `products` ile doldurun; her satırda artık `itemId` var. Liste tıklamaya göre azalan sıradadır: "en çok tıklanan 20 ürün" grafiği ilk 20 satırdır.

## Menüye göre süzme

- `menu`: menü görünümünün kimliği ya da ana menü için `main`. Verilmezse bütün menüler. `items` ile birlikte kullanılabilir; dosyada da geçerlidir.
- Süzgeç açılış, tıklama, oturum, ürün, kategori ve saatleri daraltır. Görüşler ve çağrı yanıtı menüye bağlı değildir, değişmez.
- `menus`: aralıktaki menüler, süzgeçten bağımsız. `id: null` ana menüdür. Kaldırılmış görünüm yalnız bu aralıkta kaydı varsa gelir. Alan yoksa sunucu eskidir; seçimi göstermeyin.
- `menuUnknown`: hangi menüden geldiği bilinmeyen kayıt sayısı (bu özellikten öncekiler). Hiçbir menünün sayısına eklenmez.
- Misafir sayfası menü yanıtındaki `menuId` değerini (ana menüde `null`) `POST /pos/qr/visit` gövdesinde aynen gönderir. Yanıtta alan yoksa göndermeyin. Gönderilmezse masadaki ziyaret o an geçerli görünüme yazılır, özel adresteki bilinmeyen sayılır.

```json
{ "menu": "…", "menuUnknown": 12, "menus": [{ "id": null, "name": null, "opens": 6, "clicks": 15 }, { "id": "…", "name": "Öğle menüsü", "opens": 3, "clicks": 8 }] }
```

```json
{ "range": { "from": "2026-11-01", "to": "2026-11-30" }, "items": ["…"],
  "totals": { "opens": 3, "clicks": 4, "sessions": 2, "…": "…" },
  "products": [{ "itemId": "…", "name": "Çay", "category": "Sıcak içecek", "clicks": 3, "views": 2, "bought": 0, "missedBp": 10000 }],
  "categories": [{ "name": "Sıcak içecek", "clicks": 3, "shareBp": 7500 }],
  "hours": [{ "hour": 9, "opens": 2, "clicks": 2, "occupancyBp": null, "shareBp": 5000 }] }
```

## Çok bakılıp az satılanlar

`looked`: bakışı satışa dönmeyen en çok 10 ürün, en çok kaçan önce. Alan yoksa sunucu eskidir; `null` ise süzgeç vardır ya da kayıt yorum için azdır: bölümü göstermeyin. `[]` böyle ürün yok demektir.

- `sold` ürünün aynı günlerde bu şubede ödenmiş bütün satışıdır (garsona söylenen, kasa ve menü içinde satılan dahil; iade düşülür). `bought` ise yalnız telefondan sipariş verendir.
- `views` ziyarettir: karekodu yeniden okutan misafir yeniden sayılır. Satış, aralıktaki ilk bakıştan başlayarak sayılır; menü aralığın ortasında açıldıysa önceki satışlar girmez.
- `usual`: bu kadar bakışta ürünün kendi kategorisinin olağan satışı (ortanca satış/bakış oranıyla; oran biri aşmaz). Yarısından az satılan yazılır; kategorisinin ortancası kadar satan ürün yazılmaz. Kategoride en az 10 kez bakılan 4 ürün ve ürün için en az 8 beklenen satış gerekir. Kategorisiz ürün değerlendirilmez.
- `reasons`: `PHOTO` görseli yok, `DESCRIPTION` açıklaması yok, `PRICE` fiyatı kategorisindeki ortancanın en az 1,5 katı (`price` ve `categoryPrice` kuruş, QR menüdeki fiyat; otomatik kampanya düşülmez). Tartılı ürün fiyat karşılaştırmasına girmez; menüde fiyat gösterilmiyorsa bu neden hiç gelmez. Bunlar görünen eksiklerdir, kesin neden değildir; boş gelebilir. Tanınmayan değeri atlayın.
- QR menüde kendisi ya da kategorisi gizlenen, fiyatı satışta sorulan ve şubede satışta olmayan ürün gelmez.

```json
{ "looked": [{ "itemId": "…", "name": "Levrek", "views": 80, "sold": 6, "usual": 40, "reasons": ["PHOTO", "PRICE"], "price": 45000, "categoryPrice": 20000 }] }
```

## Karekodu az okutulan masalar

`tableCodes`: `{ since, scans, seated, rare }`. Alan yoksa sunucu eskidir; `null` ise süzgeç vardır ya da aralıkta masadan açılış yoktur. Bölümü yalnız `rare` doluyken gösterin.

- Menü açılışı artık masasıyla yazılır (`POST /pos/qr/visit`, masa karekodun imzalı adresinden gelir; sayfa bir şey göndermez). Eski kayıtların masası yoktur: hesaplar, aralıkta masası bilinen ilk açılıştan (`since`) sonra sayılır.
- `usual`: en az 10 hesabı olan öteki masaların (en az 3 masa) hesap başına açılış oranlarının ortancasıyla bu masada beklenen açılış. Beklenen en az 15 ve gerçekleşen bunun onda biri ya da altıysa masa `rare` içindedir (en çok 20, en çok kaçan önce).
- Arşivlenmiş masa ve bölüm gelmez.

## Dosya

`GET /pos/delivery/:branchId/report/export?from=&to=&items=&format=xlsx|csv&table=products|categories|hours`

- Ekrandaki `from`, `to` ve `items` değerlerini aynen gönderin; sayılar raporla aynı yerden yazılır.
- `format` verilmezse `xlsx`. Excel'de `table` verilmezse özet, ürünler, kategoriler ve saatler ayrı sayfadadır. CSV tek tablodur; `table` verilmezse ürünler.
- Yanıt dosyadır, ad `Content-Disposition` başlığındadır. Başlıklar isteğin dilindedir.

## Hatalar

| Kod | Durum |
|---|---|
| `400` | Tarih geçersiz ya da 366 günden uzun, `items` bozuk ya da 100'den çok, `menu` bozuk, `format`/`table` bilinmiyor |
| `403` | İzin yok |
| `404` | Şube, ürün ya da menü görünümü yok |

`message` kişinin dilinde gelir, olduğu gibi gösterin.

## Önerilerin sonucu

`offers`: "Yanına ister misiniz?" önerisi kaç siparişte gösterildi, kaçında alındı. Alan yoksa sunucu eskidir; `null` ise ürün ya da menü süzgeci vardır ya da bu aralıkta öneri gösterilen sipariş yoktur.

```json
{ "offers": { "channels": [{ "kiosk": false, "orders": 200, "taken": 46 }], "revenue": 345000,
  "products": [{ "itemId": "…", "name": "Kola", "shown": 180, "taken": 45, "revenue": 300000, "ignored": false, "beside": [{ "itemId": "…", "name": "Burger" }] }] } }
```

- Yalnız onaylanan siparişler sayılır; sipariş vermeden ayrılan misafir sayılmaz. Kayıt bu sürümle başlar, eski siparişte öneri bilgisi yoktur.
- `revenue` (kuruş) ödenmiş adisyonlarda öneri gösterildikten sonra eklenen satırların tutarıdır (menüden eklenen de alınmış sayılır); iptal ve ikram sayılmaz, kampanya indirimi ve ücretli seçenek tutara girmez, iade edilen adet düşer, masa birleşince satır yeni adisyonundan okunur, adisyonun bütününe yapılan indirim düşmez.
- `ignored`: en az 20 siparişte gösterilip hiç alınmadı. `beside`: ürünün şu an yanında önerildiği ürünler (en çok 3); öneri onların sayfasından değiştirilir.
