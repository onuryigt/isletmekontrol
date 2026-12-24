# Görevde merkez onayı

Sunucu hazır; ekran yapılacak (panelde görev formu, görev ayrıntısı ve onay kuyruğu; telefonda görev ayrıntısı; şubelere dağıtım). Yeni alanlar isteğe bağlıdır; bugünkü ekran ve kasa aynen çalışır.

**Yetenek bayrağı:** `GET /tasks/day` kökünde `acceptsApproval: true`. Yoksa sunucu eskidir; `approvalRequired` gönderilirse `400` döner.

## Akış

1. Merkez `approvalRequired: true` ile görev açar.
2. Şube bitirince görev kapanmaz, onaya gider: `status` `OPEN` kalır, `awaitingApproval: true` olur. Fotoğraf, açıklama ve kontrol listesi koşulları bu anda aranır.
3. Merkez onaylar (görev `DONE` olur) ya da gerekçeyle geri gönderir (görev şubede yeniden açıktır).

- "Merkez": `TASK_MANAGE` izni işletme ya da hesap kapsamında olan ve şubeyi kapsayan kişi. Şube müdürü onaylayamaz. İşi gönderen kişi, merkez de olsa kendi işini onaylayamaz.
- Onaylanan görevin `completedAt` ve `completedByName` alanları şubenin gönderdiği an ve kişidir; onayın gecikmesi şubeyi geç göstermez.
- Bekleyen görev gecikmiş sayılmaz, hatırlatma gitmez. Fotoğraf, dosya, kontrol listesi ve görev alanları kilitlidir; önce geri çekilir.
- Merkez onaylı görevin başlığını, açıklamasını, sürelerini, koşullarını ve listesini yalnız merkez değiştirir, görevi yalnız merkez siler. Şube müdürü kişiye atayabilir ve aciliyetini değiştirebilir.

## Uçlar

| Uç | Ne yapar |
|---|---|
| `POST /tasks`, `POST /tasks/urgent`, `PATCH /tasks/:id` | İsteğe bağlı `approvalRequired` |
| `POST /network/dispatches` | İsteğe bağlı `approvalRequired` (bütün hedef şubelerde) |
| `POST /tasks/:id/complete` | `{ "done": true, "note": "…" }` onaya gönderir; `{ "done": false }` bekleyen görevi geri çeker |
| `POST /tasks/:id/approve` | Onaylar. Gövde yok |
| `POST /tasks/:id/return` | `{ "reason": "Fiyat etiketi eksik" }` (3-1000 karakter) |
| `GET /tasks/approval-queue?branchId=` | `{ "count": 3, "tasks": [görev…] }`, en çok bekleyen üstte (en çok 300). Merkez olmayan boş alır |

Görev yanıtındaki yeni alanlar:

```json
{
  "status": "OPEN", "approvalRequired": true, "awaitingApproval": true,
  "submittedAt": "…", "submittedByName": "Ali", "approvedAt": null, "approvedByName": null,
  "returned": { "reason": "Fiyat etiketi eksik", "at": "…", "byName": "Yeliz" },
  "canComplete": false, "canWithdraw": true, "canApprove": false, "canSetApproval": false
}
```

- Düğmeler: "Bitir" `canComplete`, "Geri çek" `canWithdraw`, "Onayla" ve "Geri gönder" `canApprove`, formda onay anahtarı `canSetApproval`.
- `returned` son geri gönderiştir ve yeniden gönderilince de kalır; `awaitingApproval: false` iken öne çıkarın.
- `GET /tasks/day` özetinde `summary.awaitingApproval`; `GET /network/dispatches` satırlarında `approvalRequired`, `awaitingApproval` (sayı) ve `branches[].awaitingApproval`.

Bildirimler (var olan türler): gönderince merkeze `TASK_COMPLETED`, onayda `TASK_REVIEWED`, geri gönderince `TASK_ASSIGNED`.

## Değerlendirme ve prim

- Değerlendirme süresi onaydan başlar: `waitingHours`, `GET /tasks/review-queue` ve `GET /tasks/overdue` geç onaylanan görevi gecikmiş saymaz.
- Görev puanı şubenin bitirdiği döneme yazılır. Onay ay kapandıktan sonra gelse de puan o ayındır; önceden verilen ödül değişmez.
- Puan planında (`GET /bonus/plans/:id/results`) kişide ve `totals` içinde `pendingTaskPoints`: o dönemde bitirilip onay bekleyen görevlerin puanı. Toplama dahil değildir. Personelin `GET /bonus/my` yanıtında `current` ve `history[]` içindedir. `0` değilse "Onay bekleyen görev puanı: 30" gösterin. Alan yoksa sunucu eskidir.
- Bitmiş dönemin geç onayı kişiyi yeni bir ödül eşiğine ulaştırırsa planı yönetenlere `TASK_LATE_REWARD` bildirimi gider (kişi, plan, dönem, ödül). Ödül Prim ekranında o dönemden verilir.

## Hata kodları

| Kod | Durum | Anlamı |
|---|---|---|
| `TASK_AWAITING_APPROVAL` | 409 | Görev onay bekliyor; önce geri çekin |
| `TASK_NOT_SUBMITTED` | 409 | Görev onay beklemiyor (karar verilmiş ya da geri çekilmiş); ekranı yenileyin |
| `TASK_HQ_ONLY` | 403 | İşlem yalnız merkezin |
| `TASK_OWN_SUBMISSION` | 403 | Kendi gönderdiği iş |
| `TASK_DONE` | 409 | Tamamlanan görevin onay koşulu değişmez |
| (kodsuz) | 404 | Görev başka şubenin ya da hesabın |

Tekrarlı görev kuralında onay koşulu henüz yoktur.
