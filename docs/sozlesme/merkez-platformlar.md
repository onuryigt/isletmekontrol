# Bütün şubelerin yemek platformları: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Göç yok; uçlar varsa özellik vardır (eski sunucu `404` verir). Kasada bayrak: `GET /pos/terminal/delivery` yanıtında `acceptsPrepTime: true`.

## Panel (`POS_MANAGE`; kişi yalnız yetkili olduğu şubeleri görür)

### `GET /pos/delivery-platforms`

```json
{
  "prepMinutes": [10, 15, 20, 30],
  "maxRows": 100,
  "branches": [{
    "branchId": "…", "branchName": "Kadıköy", "businessId": "…", "businessName": "…", "currency": "TRY", "today": "2026-12-27",
    "platforms": [{ "platform": "GETIR", "state": "OPEN", "minutes": 15, "orders": 12, "total": 480000, "cancelled": 1, "waiting": 2 }]
  }]
}
```

- Her şubede bütün platformlar gelir. `state`: `OPEN`, `CLOSED` ya da `NONE` (bağlı değil; `minutes` boştur).
- `orders` ve `total` (kuruş) şubenin bugünkü iş günüdür; iptal, ret ve teslim edilemeyen sayılmaz, onlar `cancelled`tadır. İşletmelerin para birimi farklı olabilir; ekran farklı birimleri toplamasın.
- `waiting` onay bekleyen siparişlerin tamamıdır; dünden kalan da sayılır.
- Bağlantı anahtarı ve mağaza kodu bu yanıtta yoktur. Bağlantı kurmak ve ürün eşlemek yine şubenin kendi sayfasındadır.

### `POST /pos/delivery-platforms`

```json
{ "branchIds": ["…"], "platforms": ["GETIR"], "enabled": false, "minutes": 20 }
```

`enabled` ve `minutes` ayrı ayrı ya da birlikte gönderilir; biri zorunludur. Yanıt `200`:

```json
{ "changed": 1, "unchanged": 0, "skipped": 1, "failed": 1, "unknown": 0,
  "results": [{ "branchId": "…", "platform": "GETIR", "status": "SKIPPED", "code": "NOT_CONNECTED", "message": "…" }] }
```

| `status` | Anlamı |
| --- | --- |
| `CHANGED` / `UNCHANGED` | Değişti / zaten böyleydi |
| `SKIPPED` | Şubede bu platform bağlı değil |
| `FAILED` | Yapılamadı; `message` nedeni istek dilinde söyler, satır eski halinde kalır. Teknik hatada `code: "NOT_APPLIED"` |
| `UNKNOWN` | Kaydın sonucu doğrulanamadı (`code: "RESULT_UNKNOWN"`): değişmiş de olabilir. Ekran listeyi yenileyip satıra yeniden baktırsın, isteği kendiliğinden yinelemesin |

- Yanıt bütün satırlar bitince gelir; bir satırın hatası ötekileri kesmez. Satırlar birbirini etkilemez. Aynı istek yeniden gönderilebilir; yapılmış satır `UNCHANGED` döner.
- Kapalı platform açılırken bağlantı sınanır, bu yüzden açmak kapatmaktan uzun sürer. Açma ve kapama, sunucudan sipariş takibini kapatır (şube sayfasındaki kuralın aynısı).
- Bir istekte en çok `maxRows` eşleşme (şube × platform) gider; fazlası `400 POS_PLATFORM_ROWS_LIMIT`. Ekran bölerek göndersin.

## Kasa (şube yöneticisi)

`POST /pos/terminal/delivery/prep-time` `{ "platform": "GETIR", "minutes": 20 }` → `{ "ok": true }`. Yoğunken süreyi uzatmak içindir. Kasadaki `platforms` satırında `minutes`, yanıtın kökünde `prepMinutes` seçenekleri gelir.

- Süre bundan sonra onaylanan siparişlerde ve otomatik kabulde geçer; onaylanmış siparişin saati değişmez. Onay sırasında elle seçilen süre önce gelir.
- Süre değişince bağlantı yeniden sınanmaz ve takip durmaz.

## İşlem kaydı

`pos.channel_switched` (panel ve kasa) ve `pos.channel_prep_time`: kim, hangi şube, hangi platform.

## İstek kaydı

Yanıttaki `requestLog: true` ise platforma giden isteklerin listesi açıktır: `docs/sozlesme/platform-istek-kaydi.md`.
