# Asistana fotoğraf ya da PDF ile soru: ekran sözleşmesi

Sunucu ve ekran hazır (`AssistantFile.tsx`). Kişi bir fotoğraf ya da PDF ekler, sorusunu yazar, en çok kaç kredi harcayacağını görüp onaylar. Yanıt `asistan-arka-plan.md` içindeki işin aynısıyla hazırlanır: durum, okunmamış sayısı, bildirim ve canlı akış orada anlatılır. Yalnız metin belgesiyle sorulan soru (`attachment`) eskisi gibi çalışır; fotoğraf ya da PDF'in yanındaki metin belgesi bu yolla gider.

Yetenek bayrağı: `GET /ai` yanıtındaki `fileQuestions`. Alan yoksa sunucu desteklemiyordur; `types` boşsa bu hesapta kapalıdır (asistan ya da belge okuma ayarı kapalı, sağlayıcı yok). İki durumda da dosya düğmesi gösterilmez.

```json
{
  "fileQuestions": {
    "types": ["image/jpeg", "image/png", "image/webp", "application/pdf"],
    "maxBytes": 8388608,
    "maxFiles": 3,
    "pdfTotalBytes": 12582912,
    "textTotalBytes": 120000,
    "pdfMaxPages": 5,
    "imageMaxPixels": 50000000,
    "imageMinSide": 32
  }
}
```

`types` sağlayıcıya göre değişir (kimi sağlayıcı PDF okumaz); dosya seçicinin `accept` değeri buradan kurulur.

`maxFiles` bir soruya eklenebilen dosya sayısıdır; alan yoksa sunucu eskidir ve bir dosya eklenir. `pdfTotalBytes` PDF'lerin toplam boyut sınırıdır (fotoğraflar küçültüldüğü için sayılmaz).

`textTotalBytes` varsa fotoğraf ya da PDF'in yanında metin belgesi de gönderilebilir (`text/plain`, UTF-8; Excel ve HTML ekranda metne çevrilir). Değer, metin belgelerinin toplam boyutudur. `text/plain` bilerek `types` içinde değildir: tek başına bu yolla sorulmaz (`415`). Alan yoksa sunucu eskidir, belgeler karışmaz.

Bütün uçlar `AI_USE` ister. Başkasının sohbeti ve işi `404` döner. Destek görüntülemesinde soru sorulamaz (`403`).

## 1. En yüksek tutar: `POST /ai/runs/file/quote`

Ücretsizdir; dosyanın kendisi gönderilmez, hiçbir şey ayrılmaz. Kişi göndermeye basınca sorulur; soru, model, derinlik ya da dosya değiştiyse yeniden sorulur. Her tuşta sorulmaz (sınır 15 dakikada 60).

```json
{ "text": "Fişin toplamı ne?", "mimeType": "application/pdf", "size": 183204, "pages": 2, "conversationId": "uuid", "model": "auto", "effort": "low" }
```

Birden çok dosyada üç dosya alanının yerine `files` gönderilir; tutar bütün dosyaların toplamıdır:

```json
{ "text": "Karşılaştır", "files": [{ "mimeType": "image/jpeg", "size": 90211 }, { "mimeType": "application/pdf", "size": 183204, "pages": 2 }] }
```

Zorunlu: `text` (1-8000 karakter), `mimeType`, `size` (bayt). `pages` PDF'in sayfa sayısıdır; verilmezse beş sayfa sayılır ve tutar yüksek çıkar, beşten büyükse `422 AI_FILE_LIMIT` döner. `effort` verilmezse sohbetinki, o da yoksa `medium`.

Yanıt `200`:

```json
{
  "maxCredits": 73,
  "ownKey": false,
  "model": { "key": "claude-opus-5-5", "label": "Claude Opus" },
  "effort": "low",
  "balance": { "period": "2027-03", "reserved": 0, "balance": 410, "monthly": { "granted": 500, "used": 90, "remaining": 410 }, "extra": 0, "low": false, "exhausted": false },
  "me": { "used": 12, "limit": null },
  "blocked": null,
  "message": null
}
```

| Alan | Anlamı |
|---|---|
| `maxCredits` | Bu soru en çok bu kadar harcar; çoğu yanıt daha az harcar. Düşen kredi yanıttadır. |
| `ownKey` | Hesabın kendi anahtarı kullanılır: `maxCredits` 0'dır, ücreti sağlayıcı alır |
| `blocked` | `CREDITS` (bakiye yetmiyor) ya da `USER_LIMIT` (kişinin aylık sınırı yetmiyor). Gönderme düğmesi kapatılır, `message` gösterilir. |
| `balance` | `GET /ai` içindeki `balance` ile aynı |

## 2. Gönderme: `POST /ai/runs/file`

`multipart/form-data`, dosya alanı `file`. Alanlar:

| Alan | Zorunlu | Açıklama |
|---|---|---|
| `file` | evet | Bir ile `maxFiles` arası dosya; birden çoksa aynı alan adı yinelenir. Sağlayıcıya bu sırayla gider; metin belgeleri (parçanın türü `text/plain`) fotoğraf ve PDF'lerden sonra numaralanır. |
| `requestId` | evet | Soru başına bir kez üretilen uuid; bağlantı koparsa aynı kimlik ve aynı alanlarla yeniden gönderilir |
| `text` | evet | Soru |
| `approvedCredits` | evet | Kişinin onayladığı `maxCredits` (kendi anahtarda `0`) |
| `conversationId`, `model`, `effort` | hayır | Tutar sorulurken gönderilenle aynı olmalı |
| `fileName` | hayır | Sohbette görünecek ad, en çok 120 karakter. Verilmezse "Fotoğraf" ya da "PDF belge" yazılır. |

Yanıt `202` ve iş durumu. Dosyalı işte `approvedCredits` doludur; öteki işlerde `null`.

```json
{
  "id": "uuid", "conversationId": "uuid", "status": "RUNNING", "step": "THINKING",
  "credits": 0, "approvedCredits": 73,
  "question": { "role": "USER", "content": "Fişin toplamı ne?", "attachmentName": "fis.jpg", "fileType": "image/jpeg" },
  "answer": null
}
```

İletilerde yeni alanlar: soruda `fileType` (fotoğraf ya da PDF ile sorulduysa dosya türü, yoksa `null`; dosyalardan biri PDF ise PDF) ve `fileCount` (yalnız birden çok dosyada), yanıtta `truncated` (yanıt uzunluk sınırında kesildi). Yanıtın `intent` ve `grounding` değeri `document` olur.

Dosya sunucuda saklanmaz; önizleme yalnız seçildiği cihazda gösterilebilir. Ekran, sorulan dosyayı sekme açık kaldıkça sohbetteki adından yeniden açar. Sağlayıcıya yalnız soru ve dosya gider; dosyanın adı, sohbet geçmişi ve işletme verisi gitmez. Sonraki yazılı sorular bu soru ve yanıtı geçmişte görür, dosyayı görmez.

## 3. Yeniden deneme: `POST /ai/runs/:id/retry-file`

`multipart/form-data`: aynı dosya ya da dosyaların hepsi (`file`; sıra değişebilir), yeni `requestId`, `approvedCredits`, isteğe bağlı `model` ve `effort`. Sorunun `fileType` alanı doluysa bu uç, boşsa `POST /ai/runs/:id/retry` kullanılır. Önce tutar yeniden sorulur. `model` ve `effort` verilmezse önceki denemeninkiler kullanılır; tutar ile deneme aynı seçimle hesaplansın diye ikisi de hem tutar isteğinde hem burada açıkça gönderilir. Yanıt `202` ve yeni iş.

## 4. Hata kodları

Bu yanıtlarda iş açılmaz, kredi düşmez.

| Durum | `code` | Ek alan | Ne zaman |
|---|---|---|---|
| 400 | | | Eksik ya da geçersiz alan (boş soru, geçersiz karakter, olmayan model) |
| 400 | `AI_ATTACHMENT_DIFFERENT` | | Yeniden denemede başka dosya geldi |
| 403 | `AI_FEATURE_OFF` | | Asistan ya da belge okuma kapalı, sağlayıcı yok |
| 409 | `AI_PRICE_CHANGED` | `maxCredits` | Onaylanan tutar yetmiyor (sayfa sayısı, model ya da anahtar değişti). Yeni tutar gösterilip yeniden onay istenir, yeni `requestId` ile gönderilir. |
| 409 | `AI_RUN_ACTIVE`, `AI_RUN_LIMIT`, `AI_REQUEST_REUSED` | | `asistan-arka-plan.md` |
| 413 | `DOCUMENT_TOO_LARGE` | | Dosya `maxBytes` üstünde |
| 415 | `AI_FILE_TYPE` | `allowed` | Dosyanın içeriği izin verilen türlerden değil. Adı ve uzantısı dikkate alınmaz. Fotoğraf ya da PDF olmadan yalnız metin belgesi gelirse de döner. |
| 422 | `AI_FILE_LIMIT` | `limit`, `actual`, `max` ya da `min` | `PDF_PAGES`, `PDF_BYTES`, `TEXT_BYTES`, `IMAGE_PIXELS`, `IMAGE_SIDE` |
| 422 | `AI_FILE_UNREADABLE` | | Bozuk ya da şifreli dosya; boş ya da UTF-8 olmayan metin |
| 429 | | | Kişi başına 15 dakikada en çok 20 dosya, 60 tutar sorma |

İşin `errorCode` alanında çıkabilecek yeni değerler (kredi düşmez):

| `errorCode` | Ne yapılmalı |
|---|---|
| `AI_CREDITS_EXHAUSTED`, `AI_USER_LIMIT` | Tutarın tamamı karşılanmıyor; bir kısmıyla başlanmaz. `error` gösterilir. |
| `AI_PRICE_CHANGED` | Tutar yeniden sorulup onaylatılır, `retry-file` |
| `AI_FILE_LIMIT` | PDF çok yoğun, onaylanan tutara sığmıyor; daha az sayfa istenir |
| `AI_PROVIDER_UNSUPPORTED_DOCUMENT`, `AI_OWN_KEY_UNSUPPORTED_DOCUMENT` | Sağlayıcı dosyayı kabul etmedi; başka dosya istenir |
| `AI_ATTACHMENT_REQUIRED` | Sunucu yeniden başladı; dosya yeniden seçtirilip `retry-file` |
