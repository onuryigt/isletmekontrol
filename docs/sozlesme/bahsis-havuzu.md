# Bahşiş havuzu

Sunucu tarafı hazır; ekran yapılacak (telefonda "Bahşiş dağıtımı", masaüstünde prim paylaşımı penceresi). Yeni alanlar isteğe bağlıdır, gönderilmezse paylaşım bugünkü gibi elle yazılan havuzla açılır. Tutarlar kuruş, günler iş günüdür (`YYYY-AA-GG`).

## Yetenek bayrağı

`GET /bonus/shares` satırlarında ve `GET /bonus/shares/:id` yanıtında `tipPool` alanı var. Liste boşsa `GET /bonus/shares/tip-pool` `200` veriyorsa destekleniyordur; eski sunucu `400` verir.

## Uçlar

İzin `BONUS_MANAGE`; Prim ve Satış ekranı modülleri açık olmalı. Kapsam dışındaki işletme ya da şube `403`, başka hesabınki `404`.

| Uç | Ne yapar |
|---|---|
| `GET /bonus/shares/tip-pool?businessId&branchId&periodStart&periodEnd&shareId` | Seçilen şube ve dönemin tahsil edilen net bahşişi. `branchId` yoksa işletmenin bütün şubeleri. `shareId`: düzenlenen paylaşım, kendi günleri dolu sayılmaz |
| `POST /bonus/shares` | `tipPool: true` ile havuzu sunucu hesaplar ve dönemin bütün günlerini ayırır. `poolAmount` gönderilmeyebilir; gönderilirse ekranda görünen tutardır ve hesapla aynı olmalıdır |
| `PUT /bonus/shares/:id` | Şube ya da dönem değişince tutar ve günler yenilenir. `tipPool: false` günleri bırakır |
| `POST /bonus/shares/:id/calculate` | Tutarı tahsilata göre yeniler ve dağıtır |
| `POST /bonus/shares/:id/finalize` | Personel ödemelerine aktarır; son gün bitmiş ve tutar tahsilata eşit olmalı |
| `DELETE /bonus/shares/:id` | Günleri yeniden açar. Aktarımı geri almak (`reopen`) günleri bırakmaz |

Net bahşiş, bahşiş raporundaki (`/pos-admin/reports/tips`) tutarla aynıdır: bekleyen, başarısız ve silinen ödeme girmez.

Örnek, `GET /bonus/shares/tip-pool?businessId=…&branchId=…&periodStart=2026-05-01&periodEnd=2026-05-03`:

```json
{
  "periodStart": "2026-05-01", "periodEnd": "2026-05-03",
  "amount": 230100, "cashPayout": 180100, "ended": true,
  "rule": "POOL", "ruleLabel": "Havuz",
  "days": [{ "branchId": "11111111-1111-4111-8111-111111111111", "businessDate": "2026-05-01", "amount": 230100 }],
  "taken": [{ "branchId": "11111111-1111-4111-8111-111111111111", "branchName": "Kadıköy", "from": "2026-05-03", "to": "2026-05-03", "shareId": "22222222-2222-4222-8222-222222222222", "shareName": "Mayıs başı" }]
}
```

- `taken` boş değilse bu dönem kaydedilemez; ekran günleri ve havuzun adını gösterip dönemi değiştirtmeli. Kişinin yetkisi o paylaşımı kapsamıyorsa `shareId` ve `shareName` `null` gelir.
- `days` yalnız bahşiş olan günleri taşır; bahşişsiz gün de ayrılır.
- `cashPayout` nakit dışı alınan bahşiştir; bahşiş raporundaki gibi kasadan nakit verilir.
- `rule` işletmenin bahşiş kuralıdır (`TAKER`, `WAITER`, `POOL`). `POOL` değilse rapor bahşişi zaten kişilere yazar; ekran iki kez dağıtılmaması için uyarmalı.
- `ended: false`: son gün sürüyor. Paylaşım taslak olarak açılır, aktarılamaz.

Paylaşımın ayrıntısında `tipPool` ve `tips` gelir (elle yazılan havuzda `tips: null`):

```json
{ "tipPool": true, "poolAmount": 230100, "tips": { "collected": 235100, "difference": 5000, "cashPayout": 185100, "ended": true, "days": [{ "branchId": "11111111-1111-4111-8111-111111111111", "businessDate": "2026-05-01", "amount": 230100 }] } }
```

`difference` 0 değilse (ör. çevrimdışı cihazın bahşişi sonradan geldi) `warnings` içinde uyarı da gelir.

## Hata kodları

| Kod | Durum | Anlamı |
|---|---|---|
| `TIP_DAYS_TAKEN` | 409 | Dönemin en az bir günü başka havuzda; `taken` listesi gelir, hiçbir şey kaydedilmez |
| `TIP_POOL_CHANGED` | 409 | Gönderilen ya da kayıtlı tutar tahsilata eşit değil; güncel tutar `amount`. Aktarımda önce yeniden hesaplanır |
| `TIP_PERIOD_OPEN` | 409 | Son gün bitmedi, aktarılamaz |
| `TIP_POOL_EMPTY` | 400 | Dönemde tahsil edilmiş bahşiş yok |
| `TIP_POOL_TOO_LARGE` | 400 | Bahşiş tek paylaşımın sınırını (21.474.836,47) aşıyor; dönem kısaltılır ya da şube seçilir. Öneri ucu tutarı yine verir |

Aynı anda iki kayıt birbirini beklerse `503` (`BUSY`) dönebilir; hiçbir şey yazılmamıştır, istek yeniden gönderilir.

Dış kasa programından gelen satışların bahşişi havuza girmez; yalnız bu sistemin satış ekranında alınan bahşiş sayılır.

## Önerilen oranların sonucu

`GET /pos-admin/reports/tips` yanıtındaki `rates`, seçilen aralıkta kasada önerilen bahşiş oranlarının sonucudur. Birkaç işletme birlikte bakılırken, dosya çıktısında bahşiş alınabilen ödeme yokken ve bakılan şubelerin bütün kasalarında bahşiş kapalıyken `null`.

- `offered`: bahşiş alınabilen yöntemle kasada alınan ödeme; `tipped` bunlardan bahşişli olanlar, `base` onların tutarı. Üyenin uygulamadan ödediği girmez.
- `presets`: önerilen her oranın kaç kez seçildiği. Oran, ödeme ekranıyla aynı yuvarlamayla kuruş kuruş tanınır; bakılan şubelerdeki kasaların kendi oranları sayılır, kaldırılmış kasa sayılmaz. `typed`: elle yazılanlar. `left`: nakitte üstü alınmayan ve hazır orana uymayan bahşiş; oran yazılmadığı için `typed` ve `add` içinde yoktur.
- `add`: elle en çok yazılan oran; en az 10 kez ve bahşişlilerin %15'inde yazılmış, önerilen bir orana 1 puandan yakın olmamalı.
- `unused`: `left` dışında en az 30 bahşiş alındıysa hiç seçilmeyen oranlar.
