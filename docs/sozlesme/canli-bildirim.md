# Canlı bildirim ve bildirim süzgeci: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran aynen çalışır: zil 60 saniyede bir sayacı okur, Bildirimler sayfası "Tümü" ve "Okunmamış" gösterir.

**Yetenek bayrağı:** `GET /notifications` yanıtındaki `next` alanının varlığıdır (değeri `null` olabilir). Alan yoksa sunucu eskidir: canlı akış açılmaz, kategori ve "Okundu" süzgeci ile "Okunmadı yap" gösterilmez.

Bütün uçlar kişinin yalnız kendi bildirimleriyle ilgilidir, ayrı izin istemez. Yazan uçlar salt okunur hesapta da çalışır. İstekler her zamanki gibi `Authorization: Bearer …` ve `X-Account-Id` taşır.

## 1. Canlı akış

`GET /notifications/stream` (`text/event-stream`). Pano akışındaki `connectLive` bu uçla da çalışır (`path: '/notifications/stream'`).

| Olay | `data` | Ekran ne yapar |
|---|---|---|
| `hello` | `{}` | Bağlandı. Sayacı ve açık listeyi tazeler (bağlantı yokken gelen olmuş olabilir). |
| `notification` | `{}` | Zile yeni bildirim düştü. `GET /notifications?limit=5&state=UNREAD` okunur; daha önce görülmemiş satırlar kısa mesaj olur. |
| `changed` | `{ "topics": ["LEAVES", "SHIFTS"] }` | Bu konulardaki açık sorgular sessizce tazelenir. Mesaj gösterilmez. |
| `resync` | `{}` | Arada olay kaçmış olabilir. `hello` gibi her şey tazelenir. |

```
event: hello
data: {}

event: notification
data: {}

event: changed
data: {"topics":["TASKS"]}
```

- Olay içerik taşımaz: başlık, tutar ve kayıt kimliği yoktur. Metin `GET /notifications` yanıtından, alıcının dilinde gelir.
- Olay yalnız işlem kaydolunca ve yalnız ilgili kişiye gider.
- Art arda gelen olaylar birleşir: bir bağlantıya saniyede en çok bir kez yazılır, tek `notification` birden çok bildirim demek olabilir. `topics` da birden çok konu taşıyabilir.
- `notification` her zaman bir `changed` ile birlikte gelir. `changed` tek başına da gelir: türü sessize alan kişide, işlemi kendi yapan kişinin öteki açık ekranında ve bildirim açmayan değişiklikte.
- Bilinmeyen olay ve bilinmeyen konu yok sayılır.
- Sunucu 15 saniyede bir yorum satırı yazar ve bağlantıyı en geç 5 dakikada kapatır; ekran yeniden bağlanır. Yetki her bağlantıda yeniden denetlenir.
- **60 saniyelik yenileme kaldırılmaz.** Canlı akış ona ektir; bağlantı kopukken sayaç yoklamayla doğru kalır.

**Kısa mesaj:** metni bildirimin `title` alanı, tıklanınca gidilen yer zildeki satırla aynıdır. Kapatmak `POST /notifications/:id/read` çağırır. `kind` değeri `_FAILED` ile biten iş mesajı kapatılana kadar kalır. İlk `hello` ve ilk liste okuması mesaj göstermez; yalnız ekran açıldıktan sonra gelenler gösterilir. Sekme başına aynı bildirim bir kez gösterilir.

### Konular

`topics` değerleri bildirim kategorileridir (`GET /notifications/preferences` içindeki `categories[].code`; orada yalnız kişiye açık olanlar listelenir).

| Konu | Ne değişti | Tazelenecek ekran |
|---|---|---|
| `LEAVES` | İzin talebi, geri çekme, karar, atama, iptal, gün düzeltmesi, bakiye, hafta tatili | İzinler, İzin bakiyesi, onay sayıları |
| `SHIFTS` | Kişinin vardiyası (yalnız not değişse de), vardiya talebi, açık vardiya | Vardiyalarım, Vardiya talepleri, Açık vardiyalar |
| `REPORTS` | Rapor dosyası hazır ya da hazırlanamadı | Rapor dosyaları |
| `FINANCE` | Toplu fatura okuma bitti (yeniden okuma dahil) ve öteki gider bildirimleri | Toplu fatura okuma |
| `ASSISTANT_REPLIES` | Arka planda hazırlanan asistan yanıtı ilerledi ya da bitti, sohbet okundu (`asistan-arka-plan.md`) | Açık sohbet, sohbet listesi, okunmamış sayısı |
| `TASKS` | Görev verildi, bitti; merkez onayına gönderildi, geri çekildi, onaylandı, geri gönderildi ya da onay beklerken silindi (`gorev-merkez-onayi.md`) | Görevler, onay kuyruğu ve sayısı, açık görev |
| `INSPECTIONS` | Denetime itiraz edildi, itiraz geri alındı ya da karara bağlandı (`denetim-itirazi.md`) | Denetimler, açık denetim |
| `COMPLAINTS` | Yeni ya da değişen QR görüşü, görüldü işareti (`qr-gorus-goruldu.md`) ve şikâyet | Görüşler, görülmemiş sayısı, şikâyetler |
| ötekiler | O kategoride bildirim | O kategorinin sayfası |

İzin kararı, kararı verebilecek öteki yöneticilere de gider: bekleyenler listesi kendiliğinden kısalır. Yayınlanan, kaldırılan ya da verilen açık vardiya şubede vardiya görebilen herkese gider (bildirim açılmasa da). Onay kuyruğundan çıkan görev merkezdeki herkese, kapanan itiraz karar verebilen herkese ve itiraz edene, QR görüşü şubede satışı yöneten herkese gider; bunlar bildirim açmaz. Devir ya da takas teklifi kabul edilince teklifi açan kişiye de gider.

"Hazır" ve "hazırlanamadı" mesajları için ayrı olay yoktur; bildirimin kendisi kullanılır: `REPORT_FILE_READY`, `REPORT_FILE_FAILED`, `AI_REPLY_READY`, `AI_REPLY_FAILED`, `FINANCE_INVOICE_BATCH_READ`.

## 2. Bildirimler sayfası

`GET /notifications` yeni isteğe bağlı alanlar alır. Eski istek (`unread`, `limit`, `before`) aynı sonucu verir.

| Alan | Değer |
|---|---|
| `state` | `READ` ya da `UNREAD`; verilmezse hepsi. `unread=true` ile birlikte gelirse `state` geçerlidir. |
| `category` | Kategori kodu; birden çoksa virgülle (`SHIFTS,LEAVES`). |
| `limit` | 1-100, varsayılan 30 |
| `before`, `beforeId` | Önceki sayfanın `next` değeri, ikisi birlikte ve değiştirilmeden |

`GET /notifications?limit=50&category=SHIFTS&state=READ`

```json
{
  "unread": 13,
  "total": 21,
  "matching": 5,
  "next": { "before": "2027-03-01T09:00:00.000Z", "beforeId": "uuid" },
  "items": [
    { "id": "uuid", "kind": "SHIFT_CHANGED", "category": "SHIFTS", "title": "Vardiyanız değişti", "body": "…", "link": null,
      "entityType": "SHIFT", "entityId": "uuid", "read": true, "createdAt": "2027-03-01T09:00:00.000Z", "mutable": true }
  ]
}
```

- `unread` ve `total` süzgeçten bağımsızdır (zil ve "Okunmuşları sil" için). Süzgece uyan sayı `matching` alanındadır.
- `next` `null` ise son sayfadır. Süzgeç değişince imleç atılır ve baştan okunur.
- Kategori adları `GET /notifications/preferences` yanıtındaki `label` değerleridir.

**Yapılacak:** Tümü / Okunmamış / Okundu sekmeleri; kategori seçimi (birden çok seçilebilir); sonraki sayfa `next` ile. Bugünkü "sayfa doluysa devamı var" kuralı `next` ile değişir: aynı anda düşen bildirimler sayfa sınırında kaçmaz.

## 3. Okunmadıya çevirme

| Uç | Gövde | Yanıt |
|---|---|---|
| `POST /notifications/:id/unread` | yok | `{ "id": "uuid", "read": false }` |
| `POST /notifications/unread-selected` | `{ "ids": ["uuid"] }` (1-200) | `{ "updated": 2 }` |

Çevrilen bildirim `GET /notifications/unread-count` sayacında hemen görünür. Telefona ve e-postaya yeniden gitmez, canlı olay üretmez. Tekrarlanan istek zararsızdır. `updated` yalnız gerçekten değişen satırları sayar.

## 4. Hata kodları

| Durum | Ne zaman |
|---|---|
| `400` | Bilinmeyen `category` ya da `state`, `beforeId` kimlik değil, `ids` boş ya da 200'den çok |
| `401` | Oturum yok ya da bitti (akış dahil); ekran yeniden bağlanmayı bırakır |
| `403` | Kişi bu hesabın üyesi değil |
| `404` | Bildirim yok ya da başkasının |

## 5. Çalışma

Akış, satış ekranının canlı olay köprüsünü kullanır; birden çok sunucuda da çalışır. Yeni tablo, yeni ortam değişkeni ve kurulum adımı yoktur.
