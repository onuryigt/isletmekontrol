# Dış sisteme olay bildirimi ve API anahtarı: ekran ve alıcı sözleşmesi

Ekran: Ayarlar > API ve dış bağlantılar ("Olay bildirimleri" ve "Anahtarlar"). Bütün yönetim uçları `API_MANAGE` izni (hesap kapsamı) ve `API_ACCESS` modülü ister; yoksa `403`. Başka hesabın kaydı `404`. Bugünkü ekran ve bugünkü anahtarlar değişmeden çalışır.

**Yetenek bayrakları**

- `GET /api-access/webhooks` → `acceptsWebhooks: true`. Uç `404` dönerse sunucu eskidir, bölümü göstermeyin.
- `GET /api-access/webhooks` → `outboundOpen: false`: deneme kurulumu, dışarı gönderim kapalı. "Bu kurulumda bildirim gönderilmez" deyin; kayıt açılabilir, denemeler `OUTBOUND_CLOSED` ile başarısız görünür.
- `GET /api-access/keys` → `acceptsDataGroups: true`, `acceptsRotation: true`. Yoksa yeni alanları ve uçları kullanmayın.

## 1. Bildirim adresleri

| Uç | İş |
|---|---|
| `GET /api-access/webhooks` | Adresler, sınırlar, olay türleri |
| `POST /api-access/webhooks` | Ekler, `201` |
| `PATCH /api-access/webhooks/:id` | Yalnız gönderilen alan değişir; `active` ile durdurulur ya da açılır |
| `DELETE /api-access/webhooks/:id` | Siler; bekleyen gönderimler `CANCELLED` olur |
| `POST /api-access/webhooks/:id/secret` | İmza anahtarını yeniler. Gövde `{ "graceHours": 24 }` (0-168, yoksa 24) |
| `POST /api-access/webhooks/:id/test` | Deneme gönderir, sonucu hemen döner (en çok 15 sn). Dakikada 10. |

```json
{ "name": "Muhasebe", "url": "https://kanca.ornek.com/roof", "events": ["sale.completed", "sale.refunded"], "branchIds": ["…"] }
```

| Alan | Değer |
|---|---|
| `name` | 2-80 harf, zorunlu |
| `url` | `https://`, herkese açık alan adı, 443 ya da 8443, en çok 500 harf. IP adresi, iç ağ adı, kullanıcı adı ve `#` alınmaz: `400 WEBHOOK_URL` |
| `events` | En az biri (aşağıda) |
| `branchIds` | Boş ya da yok: bütün şubeler |

Oluşturma ve yenileme yanıtı `{ "id": "…", "secret": "whsec_…" }` (yenilemede `previousSecretUntil` da). **`secret` yalnız bu yanıtta görünür**; kopyalatın, saklamayın. Kaybolursa yenilenir. Geçiş süresinde istekler iki anahtarla da imzalanır.

Liste yanıtı:

```json
{
  "acceptsWebhooks": true, "outboundOpen": true,
  "events": ["sale.completed", "sale.updated", "sale.cancelled", "sale.refunded", "stock.changed"],
  "limits": { "maxEndpoints": 10, "timeoutSeconds": 10, "retryMinutes": [1, 5, 15, 60, 180, 360, 720, 1440], "retentionDays": 30 },
  "endpoints": [{
    "id": "…", "name": "Muhasebe", "url": "https://kanca.ornek.com/roof", "events": ["sale.completed"],
    "branches": [], "allBranches": true, "active": true, "pausedReason": null,
    "consecutiveFailures": 0, "failingSince": null, "lastAttemptAt": "…", "lastSuccessAt": "…",
    "previousSecretUntil": null, "pending": 0, "failed": 2, "createdAt": "…", "createdByName": "…"
  }]
}
```

`pausedReason`: `MANUAL` ya da `FAILING` (üç gündür hiçbir gönderim başarılı değil; hesap sahibine `WEBHOOK_PAUSED` bildirimi gider). `PATCH { "active": true }` yeniden açar, bekleyenler gönderilir. **Durdurulmuş adres için o sürede olan olaylar sıraya girmez, sonradan da gelmez**; ekranda bunu söyleyin.

Hatalar: `409 WEBHOOK_LIMIT` (en çok 10 adres), kapatılmış ya da bulunmayan şube `400`.

Deneme yanıtı: `{ "deliveryId": "…", "eventId": "…", "ok": false, "status": 302, "error": "REDIRECT", "durationMs": 84 }`.

## 2. Gönderimleri izleme

| Uç | İş |
|---|---|
| `GET /api-access/webhooks/:id/deliveries?status=&event=&limit=50&cursor=` | `{ items, nextCursor }`, yeni üstte, `limit` en çok 200 |
| `GET /api-access/webhooks/:id/deliveries/:deliveryId` | Aynı satır ve `payload` (gönderilen gövde) |
| `POST /api-access/webhooks/:id/deliveries/:deliveryId/retry` | Sonuçlanmış gönderimi yeniden sıraya alır: `{ "queued": 1 }` |
| `POST /api-access/webhooks/:id/retry-failed` | Bütün `FAILED` satırlar: `{ "queued": 12 }` |

```json
{ "id": "…", "eventId": "…", "event": "sale.completed", "branchId": "…", "status": "PENDING", "attempts": 2, "nextAttemptAt": "…", "deliveredAt": null, "createdAt": "…",
  "log": [{ "at": "…", "durationMs": 10002, "status": null, "error": "TIMEOUT" }, { "at": "…", "durationMs": 90, "status": 500, "error": "HTTP_STATUS" }] }
```

`status`: `PENDING` (sırada ya da denenecek), `DELIVERED`, `FAILED` (dokuz deneme bitti, yaklaşık iki gün), `CANCELLED` (adres silindi). `log` son 20 denemedir. Elle yeniden göndermede deneme hakkı baştan başlar, `log` sürer. Alıcının yanıt gövdesi saklanmaz.

| `error` | Anlamı |
|---|---|
| `ADDRESS` | Alan adı çözülmedi ya da iç ağ adresine çözüldü |
| `TIMEOUT` | 10 saniyede yanıt yok |
| `CONNECTION` | Bağlanılamadı ya da bağlantı koptu |
| `TLS` | Sertifika geçersiz |
| `REDIRECT` | Alıcı başka adrese yönlendirdi; izlenmez |
| `HTTP_STATUS` | 2xx dışında yanıt (`status` alanında) |
| `SECRET` | İmza anahtarı açılamadı (sunucu şifreleme anahtarı değişmiş); imza anahtarını yenileyin |
| `OUTBOUND_CLOSED` | Deneme kurulumu |

Hatalar: `409 WEBHOOK_PAUSED` (önce açın), `409 WEBHOOK_NOT_RETRYABLE` (sırada, silinmiş ya da deneme gönderimi), `404`.

## 3. Alıcının göreceği istek

`POST`, gövde JSON. 10 saniye içinde `2xx` dönmek kabul demektir; işi sonra yapın.

| Başlık | Değer |
|---|---|
| `X-Roof-Event` | Olay türü |
| `X-Roof-Event-Id` | Gövdedeki `id` |
| `X-Roof-Signature` | `t=<saniye>,v1=<özet>`; geçiş süresinde ikinci bir `v1` |

Özet: `HMAC-SHA256(secret, "<t>.<ham gövde>")`, küçük harf onaltılık. `secret`, `whsec_` başı dahil metnin kendisidir. Alıcı ham gövdeyle hesaplamalı, `v1` değerlerinden biri tutuyorsa kabul etmeli, `t` beş dakikadan eskiyse reddetmelidir (her deneme yeniden imzalanır).

- **En az bir kez** gelir: aynı olay yinelenebilir, `id` ile ayıklayın.
- **Sıra garanti değildir**: aynı fişin olaylarında en büyük `createdAt` geçerlidir.

```json
{ "id": "…", "type": "sale.completed", "createdAt": "2027-03-01T10:15:02.114Z", "branchId": "…", "data": { "sale": { "id": "…", "total": 30, "…": "…" } } }
```

| Olay | Ne zaman |
|---|---|
| `sale.completed` | Fiş tamamlandı (açık adisyonun ara kayıtları gelmez). Yeniden açılan fiş kapanınca aynı `sale.id` ile **yeniden** gelir: satışı `sale.id` ile tutun, üstüne eklemeyin |
| `sale.updated` | Tamamlanmış fişin gövdede görünen bir alanı değişti (tutar, kalem, ödeme yöntemi...) ya da fiş yeniden açıldı (`status: "OPEN"`). Aynı içerik yeniden yazılırsa gelmez |
| `sale.cancelled` | Tamamlanmış fiş iptal edildi; yeniden açılıp iptal edilen ya da başka adisyona birleşen fiş için de gelir. Hiç tamamlanmamış adisyonun iptali gelmez |
| `sale.refunded` | İade fişi yazıldı; `type: "RETURN"`, tutar artıdır, `originalSaleId` asıl satış (satış ekranı dışındaki kasalarda `null`) |
| `stock.changed` | Stok hareketi yazıldı; aynı işlemin hareketleri tek olayda, en çok 200'erlik parçalarla |
| `webhook.test` | Panelden deneme; `branchId: null` |

`data.sale` alanları `GET /v1/sales/receipts` satırıyla aynıdır; ek olarak `originalSaleId` ve `tipTotal`. Tutarlar para birimi cinsinden ondalıklıdır (`30.5`), kuruş değildir. `data.movements[]`: `id, at, businessDate, type, warehouseId, warehouseName, productId, productCode, productName, unit, quantity, balanceAfter, sourceType, sourceId`; miktarlar metindir ve çıkışta eksidir. Müşteri bilgisi, kart bilgisi ve maliyet gitmez.

Dosyadan içe aktarılan eski satışlar olay üretmez. Kasa bağlantısından ilk kez gelen geçmiş satışlar üretir; alıcı `soldAt` alanına bakmalıdır. Şubede ya da hesapta `API_ACCESS` kapalıysa olay sıraya girmez; o sırada bekleyenler modül açılana kadar gönderilmez.

## 4. API anahtarı: veri grubu

`POST /api-access/keys` gövdesine isteğe bağlı `dataGroups` eklendi: `["SALES", "STAFF", "STOCK"]` içinden en az biri. Gönderilmezse anahtar bugünkü gibi hepsini görür. `scope: "POS_READ"` ile gönderilmez (`400`).

| Grup | Uçlar |
|---|---|
| `SALES` | `/v1/sales/summary`, `/v1/sales/receipts`, `POST /v1/sales` (ayrıca `READ_WRITE` ister) |
| `STAFF` | `/v1/staff`, `/v1/shifts`, `/v1/attendance` |
| `STOCK` | `/v1/stock/levels` |
| `CUSTOMERS_WRITE`, `ORDERS_WRITE`, `TICKETS_WRITE`, `TICKETS_PAY`, `TICKETS_CANCEL` | müşteri, paket siparişi ve adisyon yazma; yalnız açıkça seçilirse ve `READ_WRITE` ile ([`dis-siparis.md`](dis-siparis.md)) |
| `PURCHASES` | `/v1/purchase-orders`; yalnız açıkça seçilirse, durum yazmak `READ_WRITE` ister ([`dis-satinalma.md`](dis-satinalma.md)) |
| `TRANSFERS` | `/v1/stock-transfers`; yalnız açıkça seçilirse, teslim almak ve e-irsaliye yazmak `READ_WRITE` ister ([`dis-transfer.md`](dis-transfer.md)) |
| her anahtar | `/v1/me`, `/v1/branches` |

İzinsiz uç `403`, `code: "SCOPE"`. Grubu ayrı verilen anahtar `ikr_` ile başlar. Listede `dataGroups: null` yalnız `SALES`, `STAFF` ve `STOCK` demektir; katalog (`dis-programdan-urun-yazma.md`) ve sipariş (`dis-siparis.md`) izinleri ayrıca seçilir; grup sonradan değiştirilemez, yeni anahtar açılır.

## 5. API anahtarı: yenileme

`POST /api-access/keys/:id/rotate`

```json
{ "closeOldAt": "2027-03-02T09:00:00Z", "expiresAt": null }
```

İkisi de isteğe bağlı. `closeOldAt` yoksa 24 saat sonra, en çok 30 gün; geçmiş an verilirse eskisi hemen kapanır. `expiresAt` yoksa eski anahtarın son kullanma anı korunur, `null` süresizdir. Yeni anahtar ad, yetki, şube, veri grubu ve günlük tavanı aynen alır.

```json
{ "id": "…", "name": "Muhasebe", "prefix": "ika_a1b2c3", "scope": "READ", "expiresAt": null, "createdAt": "…", "key": "ika_…", "old": { "id": "…", "prefix": "ika_z9y8x7", "closesAt": "2027-03-02T09:00:00.000Z" } }
```

`key` yalnız bu yanıtta görünür. Listede eski satır `rotatedToId`, yeni satır `rotatedFromId` taşır; eskinin `expiresAt` alanı kapanacağı andır. O ana kadar ikisi de çalışır; `GET /api-access/requests` ve kullanım özeti her isteği geldiği anahtarın `keyPrefix` değeriyle gösterir, eskisinin hâlâ kullanılıp kullanılmadığı oradan görülür.

Hatalar: `409 KEY_NOT_ACTIVE` (iptal ya da süresi dolmuş), `409 KEY_ALREADY_ROTATED`, `400`.

## 6. İşletim

Kuyruğa kurulumda 5 saniyede bir bakılır; geliştirme kipinde kendiliğinden gönderilmez. İmza anahtarları `POS_SECRET_KEY` ile şifrelenir (AES-256-GCM); o anahtar değişirse imza anahtarları yenilenmelidir.
