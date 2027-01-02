# QR görüşünü görüldü yapma (ekran sözleşmesi)

Sunucu hazır, ekran yapılmadı. İzin `POS_MANAGE`, kapsam o şube. Hem sabit formun hem özel formların görüşleri için geçerlidir. Yeni alanlar isteğe bağlıdır; bugünkü ekran aynen çalışır.

**Yetenek bayrağı:** `GET /pos/delivery/:branchId/feedback-forms` kökünde ya da rapor yanıtında `unseen` varsa bölümü gösterin.

## Okuma

| Uç | Yeni alanlar |
|---|---|
| `GET /pos/delivery/:branchId/report?seen=false` | `asOf`, `totals.unseen`, `feedback[].seenAt`, `feedback[].seenBy` |
| `GET /pos/delivery/:branchId/feedback-forms/:id/report?seen=false` | `asOf`, `unseen`, `rows[].seenAt`, `rows[].seenBy` |
| `GET /pos/delivery/:branchId/feedback-forms` | kökte `unseen` (şubenin bütün görülmemişleri, tarihe bakmaz), `forms[].unseen` |

- `seen=false` yalnız görülmemişleri, `seen=true` yalnız görülenleri listeler; verilmezse hepsi. Süzgeç yalnız `feedback` ve `rows` listesini daraltır; toplamlar, soru sonuçları ve sayılar aralığın bütün görüşlerinindir.
- Rapordaki `unseen` seçili tarih aralığınındır; rozet için formlar listesindeki kök sayıyı kullanın.
- `seenBy` işaretleyen kişinin adı, `seenAt` UTC zamandır; şubenin `timezone` değeriyle gösterin. Görülmemişte ikisi de `null`.
- Bu özellikten önce gelen görüşler görülmemiş başlar; "Hepsini görüldü yap" düğmesi koyun.

## İşaretleme

`POST /pos/delivery/:branchId/feedback/seen`

```json
{ "ids": ["…", "…"], "asOf": "2026-11-20T09:15:00.000Z" }
```

```json
{ "updated": 1, "unseen": 3,
  "items": [{ "id": "…", "seenAt": "2026-11-20T09:16:02.120Z", "seenBy": "Ayşe Kaya" }, { "id": "…", "seenAt": null, "seenBy": null }] }
```

- `ids`: 1-2000 görüş. Daha çoğunu parça parça gönderin.
- `asOf`: listeyi okuduğunuz yanıttaki değer; her zaman gönderin. Misafir o andan sonra yanıtını değiştirdiyse görüş işaretlenmez, `items` içinde `seenAt: null` döner: listeyi yenileyin.
- İlk işaretleyen ve saati kalır; aynı isteği yinelemek güvenlidir. Satırları `items` ile güncelleyin.
- İşareti kaldırmak için `"seen": false` ekleyin.
- Misafir yanıtını değiştirirse işaret kendiliğinden kalkar.

## Görüşün hesabı ve düşük puanın nedeni

`GET /pos/delivery/:branchId/report` yanıtında iki alan daha vardır; yoksa sunucu eskidir.

- `feedback[].bill`: `{ "number": 41, "products": ["Köfte"], "wait": 35 }`. Görüş anında o masada açık olan ya da son 30 dakikada ödenmiş **tek** hesap. Birden çok aday varsa, misafir menüyü hesap açılmadan 30 dakikadan önce okuttuysa ya da masadan o arada hesap taşındıysa `null`. Menü hesap kapandıktan sonra okutulduysa da `null`. `wait`: mutfakta en uzun bekleyen ürün, gönderilmesinden hazır ya da servis edilmesine kadar (dakika). Görüş ya da ödeme anında (hangisi önceyse) hazır denmemiş ürün varsa ve mutfak ekranı kullanılmıyorsa `null`.
- `lowScores`: puanlı hesaplar arasında düşük olanlar (1-2 yıldız ya da "Kötü"). Düşük puanlı hesap üçten azsa `null`. `products` ve `hours` (açılış saati, üçer saatlik) en az 5 hesapta geçen, en az 3'ü düşük olan ve düşük oranı onu içermeyen hesapların en az iki katı olanlardır; rastlantıyla bu kadar çıkma olasılığı %10'un sınanan ürün (saat) sayısına bölümünü aşan yazılmaz. `wait` ortancalardır ve fark en az 5 dakikaysa gelir. Hesapta birkaç puan varsa bir kez sayılır. Birliktelik neden değildir; ekranda bunu yazın. Garson adı bilerek verilmez.
- `topics`: memnun kalmayanların (3 yıldız ve altı; yıldız yoksa "Kötü" ya da tavsiye etmiyor) yorumlarında en az üç kez geçen konular, `{ comments, topics: [{ key, count }] }`; yoksa `null`. `feedback[].topics` o yorumun konularıdır. Konu sözcükten bulunur (Türkçe ve İngilizce, `pos/qr/feedback-topics.ts`); puanı yüksek olanın yorumu hiç sayılmaz. Özel formda sorunun metnine değil yanıta bakılır. Sayı konunun geçtiği yorumlardır, övgü de olabilir; ekranda bunu yazın.

## Hatalar

| Kod | Durum |
|---|---|
| `400` | `ids` boş ya da bozuk, `asOf` tarih değil, `seen` süzgeci `true`/`false` değil |
| `403` | İzin yok |
| `404` | Şube ya da görüşlerden biri bu şubede yok; hiçbiri işaretlenmez |

`message` kişinin dilinde gelir, olduğu gibi gösterin.
