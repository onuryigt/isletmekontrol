# Asistan yanıtları arka planda: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Soru bir iş olarak yürür: sayfa kapansa da yanıt kaydolur, okunmamış sayılır ve kişiye bir bildirim gider. Bugünkü `POST /ai/ask` aynen çalışır; eski ekran değişmeden kalabilir.

Yetenek bayrağı: `GET /ai` yanıtında `backgroundAnswers` varsa (`{ "pollSeconds": 3 }`) sunucu destekler. Yoksa ekran `/ai/ask` kullanmayı sürdürür.

Bütün uçlar `AI_USE` ister. Başkasının sohbeti ve işi `404` döner.

## 1. Soru gönderme: `POST /ai/runs`

`/ai/ask` gövdesinin aynısı ve zorunlu `requestId`.

```json
{
  "requestId": "0b1f6f0e-6d0e-4f0b-9f54-5f3f1a5c7f10",
  "text": "Menümü nasıl sadeleştiririm?",
  "conversationId": "uuid",
  "tool": null,
  "model": "auto",
  "effort": "high",
  "attachment": { "name": "menu.txt", "text": "..." }
}
```

`requestId` dışında yalnız `text` zorunludur. Yanıt `202` ve iş durumudur (bölüm 2). `conversationId` verilmezse yeni sohbet açılır, kimliği yanıttadır.

- `requestId` ekranda soru başına bir kez üretilir (`crypto.randomUUID()`). Bağlantı koparsa **aynı kimlikle** yeniden gönderilir; aynı iş döner, ikinci kez çalışmaz ve kredi düşmez.
- `effort` verilmezse sohbette saklanan derinlik, o da yoksa `medium` kullanılır.
- `editedFrom` (isteğe bağlı; `POST /ai/runs/file` da alır): soru, aynı sohbetteki bir sorunun düzenlenmiş hâliyse o sorunun kimliği. Eski soru ve yanıtı sohbette kalır; yeni soruda `editedFrom` döner ve ekran "Düzenlendi" yazar. Metin aynıysa ya da kimlik bu sohbetin bir sorusu değilse saklanmaz, soru yine yanıtlanır.

## 2. Durum: `GET /ai/runs/:id`

Sohbet açıkken `pollSeconds` aralığıyla yoklanır. Bu yoklama sunucuya kişinin yanıtı beklediğini de söyler; sayfa gizlenince ya da sohbet kapanınca durdurulmalıdır.

```json
{
  "id": "uuid",
  "requestId": "uuid",
  "conversationId": "uuid",
  "questionId": "uuid",
  "status": "RUNNING",
  "step": "READING",
  "reading": { "key": "revenue_today", "label": "Bugünkü ciro ne kadar?" },
  "errorCode": null,
  "error": null,
  "credits": 0,
  "attempts": 1,
  "totalCredits": 0,
  "createdAt": "2027-03-01T09:00:00.000Z",
  "startedAt": "2027-03-01T09:00:00.100Z",
  "finishedAt": null,
  "conversation": { "id": "uuid", "title": "Menümü nasıl sadeleştiririm?", "topic": "SALES", "effort": "high" },
  "question": { "id": "uuid", "role": "USER", "content": "Menümü nasıl sadeleştiririm?" },
  "answer": null
}
```

| `status` | Anlamı |
|---|---|
| `PENDING` | Sırada |
| `RUNNING` | Hazırlanıyor. `step`: `READING` (rapor okunuyor, adı `reading.label`), `THINKING` (yanıt yazılıyor) ya da henüz `null` |
| `READY` | `answer` dolu (bölüm 5'teki ileti) |
| `FAILED` | `errorCode` ve kişinin dilindeki `error` dolu, `answer` `null`; kredi düşmemiştir |

Geçen süre `startedAt` ile şimdi arasındaki farktır. `question` ve `answer` bölüm 5'teki iletinin bütün alanlarını taşır; `sources`, `table` ve öteki alanlar burada kısaltıldı.

Yanıt gösterilince `POST /ai/conversations/:id/read` çağrılır. Çağrılmazsa yaklaşık 15 saniye sonra bildirim gider.

## 3. Yeniden deneme: `POST /ai/runs/:id/retry`

Biten (`READY` ya da `FAILED`) iş için. Soru ikinci kez yazılmaz, yanıt sohbetin sonuna eklenir. Arşivdeki sohbet, yeni soruda olduğu gibi arşivden çıkar.

```json
{ "requestId": "yeni uuid", "effort": "high", "model": "auto", "attachment": { "name": "menu.txt", "text": "..." } }
```

Fotoğraf ya da PDF ile sorulan soru (`question.fileType` dolu) `retry-file` ile denenir: `asistan-dosya-sorusu.md`.

Yalnız `requestId` zorunludur; verilmeyen model ve derinlik önceki denemeden alınır. Yanıt `202` ve **yeni** işin durumudur. Eklenen belgenin metni sunucuda saklanmaz: sorunun `attachmentName` alanı doluysa ekran aynı adlı belgeyi yeniden göndermelidir.

## 4. Sohbet listesi, okunmamışlar ve derinlik

`GET /ai/conversations` yeni süzgeç alır: `unread=1` yalnız okunmamış yanıtı olan sohbetler. Yanıtta yeni alanlar:

```json
{
  "unread": 2,
  "items": [{ "id": "uuid", "title": "...", "unreadCount": 1, "running": false, "effort": "high" }]
}
```

| Uç | Ne yapar | Yanıt |
|---|---|---|
| `GET /ai/unread-count` | Arşiv dışındaki okunmamış yanıtlar. `GET /ai` içinde de `unread` olarak gelir. | `{ "unread": 2 }` |
| `GET /ai/conversations/:id` | Sohbeti okundu sayar | Bölüm 5 |
| `POST /ai/conversations/:id/read` | Tek sohbet okundu | `{ "updated": 1, "unread": 1 }` |
| `POST /ai/conversations/read` | Bütün sohbetler okundu | `{ "updated": 2, "unread": 0 }` |
| `PATCH /ai/conversations/:id` | Yeni isteğe bağlı alan `effort`: `low`, `medium`, `high`; `null` seçimi kaldırır | Sohbet ve `effort` |

Kişinin kendi sorusu ve `/ai/ask` ile beklenen yanıt okunmamış sayılmaz. Sohbeti okundu saymak bildirimini de okundu yapar.

`GET /ai` içindeki `models[]` öğeleri `thinkingLevels` taşır (ör. `["low","high"]`). Boşsa model düşünme derinliğini ayırt etmez; seçim yalnız yanıtın uzunluğunu değiştirir. Ekran yalnız listedekileri "derin düşünme" olarak sunmalıdır.

## 5. Sohbet ve ileti ayrıntısı: `GET /ai/conversations/:id`

Sohbette yeni alanlar: `effort` ve `run`. `run`, son iş bitmediyse ya da başarısızsa bölüm 2'deki durumdur (`conversation`, `question`, `answer` olmadan); öteki halde `null`. Sayfa yeniden açılınca ekran `run.id` ile yoklamayı sürdürür, `FAILED` ise "Yeniden dene" gösterir.

Asistan iletilerinde yeni alanlar:

```json
{
  "questionId": "uuid",
  "runId": "uuid",
  "provider": "claude",
  "inputTokens": 4120,
  "outputTokens": 380,
  "effort": "high",
  "durationMs": 8420,
  "credits": 3,
  "attempts": 2,
  "totalCredits": 5,
  "reports": [
    { "key": "revenue_today", "label": "Satış özeti", "path": "/panel/raporlar/ozet", "ok": true, "durationMs": 140 },
    { "key": "critical_stock", "label": "Stokta azalan ne var?", "path": null, "ok": false, "durationMs": 5020 }
  ]
}
```

| Alan | Boş (`null`) olduğu durum |
|---|---|
| `provider`, `effort`, `inputTokens`, `outputTokens` | Eski yanıt, hazır soru. Birimler, sağlayıcı saymadıysa da boştur; sıfır yazılmaz. |
| `durationMs`, `reports`, `questionId` | Eski yanıt. `reports` boş dizi ise rapor okunmamıştır. |
| `runId` | `/ai/ask` ile alınan ya da eski yanıt, kişinin kendi iletisi. Doluysa yanıt `POST /ai/runs/:runId/retry` ile yeniden denenir. |
| `attempts`, `totalCredits` | Yalnız kişinin kendi iletisinde |

`provider`: `claude`, `openai`, `gemini`, `xai`. `reports[].ok` `false` ise "okunamadı" gösterilir. `totalCredits` aynı sorunun bütün denemelerinde harcanandır.

## 6. Kredi hareketleri: `GET /ai/usage`

`items[]` yeni alanlar taşır: `conversationId`, `conversationTitle`. Yalnız isteği yapanın kendi, silinmemiş sohbetinde doludur; başkasının hareketinde ikisi de `null`. Doluysa satır sohbete bağlanabilir.

## 7. Bildirim

| `kind` | Ne zaman |
|---|---|
| `AI_REPLY_READY` | Yanıt hazır, kişi görmedi |
| `AI_REPLY_FAILED` | Yanıt hazırlanamadı, kişi görmedi |

İş başına en çok bir bildirim gider. `entityType` `AI_CONVERSATION`, `entityId` sohbet kimliği, `link` `/panel/yapay-zeka?sekme=asistan&sohbet=<id>&hesap=<hesap>`. Ekran bu bağlantıda `sohbet` değerindeki sohbeti açmalıdır. Tercih kategorisi `ASSISTANT_REPLIES` ("Asistan yanıtları"), `GET /notifications/preferences` içinde kendiliğinden listelenir.

Canlı akış (`canli-bildirim.md`) aynı adlı konuyu iş adım değiştirince, bitince ve sohbet okununca yollar. Bağlantı açıkken ekran yoklamayı beklemeden durumu okuyabilir.

## 8. Hata kodları

| Durum | `code` | Ne zaman |
|---|---|---|
| 400 | `AI_ATTACHMENT_REQUIRED` | Belgeli soru belgesiz yeniden denendi |
| 400 | `AI_ATTACHMENT_DIFFERENT` | Yeniden denemede başka adlı belge geldi |
| 403 | `AI_FEATURE_OFF` | Asistan ayarlarda kapalı |
| 409 | `AI_RUN_ACTIVE` | Bu sohbette bir yanıt hazırlanıyor |
| 409 | `AI_RUN_LIMIT` | Kişinin üç yanıtı birden hazırlanıyor |
| 409 | `AI_REQUEST_REUSED` | Aynı `requestId` başka bir soruyla geldi |

İşin `errorCode` alanı (hepsinde kredi düşmez):

| `errorCode` | Ne yapılmalı |
|---|---|
| `AI_PROVIDER_CONTEXT_LIMIT`, `AI_OWN_KEY_CONTEXT_LIMIT` | Soru, geçmiş ve belge modele sığmıyor. "Yeni sohbet aç" ve "Model değiştir" önerilir. |
| öteki `AI_PROVIDER_*`, `AI_OWN_KEY_*` | `error` gösterilir, "Yeniden dene" |
| `AI_CREDITS_EXHAUSTED`, `AI_USER_LIMIT` | `error` gösterilir; hazır sorular çalışır |
| `AI_FEATURE_OFF` | `error` gösterilir |
| `AI_ATTACHMENT_REQUIRED` | Belge yeniden istenir |
| `AI_ACCESS_CHANGED` | Kişinin asistan izni kalkmış |
| `AI_RUN_INTERRUPTED`, `AI_RUN_FAILED` | "Yeniden dene" |

`/ai/ask` aynı sağlayıcı kodlarını eskisi gibi HTTP yanıtı olarak verir (`502`).
