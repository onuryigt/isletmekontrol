# Sabit haftalık mesai, görev takvimi ve vardiyanın kaynağı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni alanların hepsi isteğe bağlıdır; göndermeyen ekran bugünkü gibi çalışır. Günler `YYYY-AA-GG`, sabit saatler şubenin yerel saatiyle `SS:DD`, diğer zamanlar ISO 8601'dir. Haftanın günü `1` pazartesi, `7` pazar.

**Yetenek bayrakları** (yoksa sunucu eskidir, yeni alan göndermeyin):

- `GET /fixed-shifts` `200` dönüyorsa sabit mesai vardır; eski sunucu `404` döner.
- Görev yanıtında `startedAt` anahtarı varsa (değeri `null` olabilir) başlatma, planlanan başlama ve görev takvimi vardır.
- Vardiya yanıtında `source` anahtarı varsa vardiyanın kaynağı gelir.

## 1. Sabit mesai

Bir satır, bir kişinin haftanın bir günündeki saatidir. Sunucu her satır için bu haftaya ve sonraki haftaya **bir kez** vardiya yazar; satırın görev adı varsa görev de açar. Yazılan vardiya sıradan vardiyadır, vardiya ekranında değiştirilir ya da silinir.

Yetki: okumak `SHIFT_VIEW` (yönetici kapsadığı şubeleri, kişi kendi satırlarını görür); yazmak o şubede `SHIFT_MANAGE`. Görev adı olan satırı eklemek, değiştirmek ya da silmek ayrıca `TASK_MANAGE` ister.

### Okuma

`GET /fixed-shifts?branchId=…&membershipId=…` (ikisi de isteğe bağlı)

```json
{ "items": [ {
  "id": "…", "branchId": "…", "branchName": "Merkez", "membershipId": "…", "personName": "Ayşe Yılmaz", "personActive": true,
  "weekday": 2, "start": "09:00", "end": "17:00", "overnight": false, "minutes": 480,
  "createsShift": true, "note": "Açılış", "stationId": null,
  "taskTitle": "Vitrin düzeni", "taskDescription": null,
  "startsOn": "2027-03-08", "endsOn": null, "paused": false, "canManage": true, "updatedAt": "…",
  "weeks": [ { "weekStart": "2027-03-08", "status": "CREATED", "reasons": [], "startsAt": "…", "endsAt": "…", "shiftId": "…", "taskId": "…" } ]
} ] }
```

- `canManage: false` satırda düzenleme düğmesi göstermeyin.
- `taskTitle`, `taskDescription` ve `weeks[].taskId` görevi görev listesinde göremeyen kişiye `null` döner (`canManage` da `false` olur).
- Satırdaki istasyon arşivlenirse yeni vardiyalar istasyonsuz oluşur.
- `personActive: false`: kişi ayrılmış ya da mesaisi kapalıdır, vardiya oluşmaz. Kişi dönerse satır kaldığı yerden sürer.
- `weeks` bu hafta ve sonrasıdır. Listede olmayan hafta henüz oluşmamıştır (saati geçmiş olabilir ya da aynı saatlerde yayınlanmamış taslak vardır).

| `status` | Anlamı |
|---|---|
| `CREATED` | Vardiya ve/veya görev duruyor. `shiftId` ya da `taskId` boşsa o kayıt açılmamış ya da silinmiştir. |
| `REMOVED` | Oluştu, sonra silindi. Yeniden oluşmaz. |
| `SKIPPED` | Yazılmadı; nedeni `reasons` alanındadır. |

| `reasons` | Anlamı | Sonra |
|---|---|---|
| `LEAVE` | O gün onaylı izin var (saatlik izin dahil) | İzin iptal edilirse yazılır |
| `OFF_DAY` | O gün haftalık izin günü | Gün kaldırılırsa yazılır |
| `OVERLAP` | Kişinin aynı saatlerde başka vardiyası var | O hafta için kesindir |
| Diğer | Vardiya uyarılarının `kind` değerleri. `CREATED` satırda yalnız uyarıdır. | |

`OVERLAP` olan haftada kişi aynı şubede çalışıyorsa görev yine açılır: `status` `CREATED`, `shiftId` `null` olur.

### Ekleme

`POST /fixed-shifts` → `201 { "items": [satır], "created": { "shifts": 2, "tasks": 2 } }`

```json
{ "branchId": "…", "membershipId": "…", "weekdays": [2, 4], "start": "09:00", "end": "17:00",
  "note": "Açılış", "stationId": null, "taskTitle": "Vitrin düzeni", "taskDescription": null,
  "createsShift": true, "startsOn": "2027-03-08", "endsOn": null }
```

- Zorunlu: `branchId`, `membershipId`, `weekdays`, `start`, `end`. Her gün için bir satır açılır; biri reddedilirse hiçbiri yazılmaz.
- `end` başlangıçtan küçükse ertesi gün biter. `startsOn` yoksa bugündür. `endsOn` son geçerli gündür.
- `createsShift: false`: yalnız görev açılır, `taskTitle` zorunludur.
- İlk vardiyalar istekle birlikte oluşur; kişiye tek bildirim gider.

### Değiştirme

`PATCH /fixed-shifts/:id`, yalnız değişen alanlar: `weekday`, `start`, `end`, `note`, `stationId`, `createsShift`, `taskTitle`, `taskDescription`, `startsOn`, `endsOn`, `paused`, `applyToUpcoming`. `null` boşaltır. Kişi ve şube değişmez; yeni satır açın.

Yanıt `{ "item": satır, "created": { "shifts": 1, "tasks": 1 }, "removed": 1, "kept": 0 }`.

- `applyToUpcoming` gönderilmezse oluşmuş haftalar olduğu gibi kalır, değişiklik sonraki yeni haftada başlar. Kaydederken "Oluşmuş vardiyalara da uygula" diye sorun.
- `applyToUpcoming: true`: başlamamış ve elle değişmemiş haftalar silinip yeni kurala göre yazılır. `kept` elle değiştirildiği, silindiği, talebe konu olduğu, görevi elle düzenlendiği ya da başlatıldığı için dokunulmayan hafta sayısıdır; sıfırdan büyükse kişiye söyleyin.
- `paused: true` üretimi durdurur, oluşmuş vardiyalara dokunmaz.

### Silme

`DELETE /fixed-shifts/:id?removeUpcoming=true` → `{ "deleted": true, "removed": 1, "kept": 0 }`. `removeUpcoming` yoksa oluşmuş vardiya ve görevler kalır.

### Hatalar

| Kod | Ne zaman |
|---|---|
| `400` | Geçersiz saat ya da gün, geçmiş `startsOn`, `endsOn` başlangıçtan önce, kişi bu şubede çalışmıyor, vardiya da görev de yok, kişide 50 satır dolu |
| `400 SHIFT_DISABLED` | Kişinin mesaisi kapalı |
| `403` | Şubeyi planlama ya da görev verme yetkisi yok |
| `404` | Satır, kişi ya da şube yok veya kapsam dışında |
| `409 FIXED_SHIFT_OVERLAP` | Kişinin aynı saatlere düşen başka sabit mesaisi ya da aynı görevi var |

`message` alanı kişinin dilinde gelir, olduğu gibi gösterin.

## 2. Görevin planlı ve gerçek süresi

Görev listesi, ayrıntısı ve takvimi şu alanları da döndürür:

| Alan | Anlamı |
|---|---|
| `plannedStartAt` | Planlanan başlama. Planlanan bitiş `dueAt` alanıdır. |
| `startedAt`, `startedByName` | Gerçek başlama ve başlatan. Gerçek bitiş `completedAt` alanıdır. |
| `plannedMinutes`, `actualMinutes` | Planlı ve gerçek süre; ucu eksikse `null` |
| `durationDifferenceMinutes` | Gerçek eksi planlı. Artı: uzun sürdü. |

- `POST /tasks` ve `PATCH /tasks/:id` isteğe bağlı `plannedStartAt` alır (`PATCH`te `null` boşaltır). `dueAt` başlamadan sonra değilse `400`.
- `POST /tasks/:id/start`, gövde `{}`: göreve başlandı. İkinci istek ilk saati değiştirmez. `{ "started": false }` geri alır. `200` ile görevin tamamı döner. Görevi tamamlayabilen başlatabilir, diğerine `403`. Tamamlanmış görevde `409 TASK_DONE`.
- Başlatmadan tamamlamak bugünkü gibi çalışır; `startedAt` ve `actualMinutes` boş kalır.
- Kasada `GET /pos/terminal/work` görevlerinde `plannedStartAt` ve `startedAt` gelir; `POST /pos/terminal/tasks/:id/start` aynı gövdeyle başlatır.

## 3. Görev takvimi

`GET /tasks/calendar?from=2027-03-08&to=2027-03-14&branchId=…&membershipId=…` (`TASK_VIEW`)

İki gün de dahildir, en çok 62 gün. Kimin hangi görevi gördüğü görev listesiyle aynıdır. `membershipId` yalnız o kişiye atanmış görevleri getirir.

```json
{ "from": "2027-03-08", "to": "2027-03-14", "truncated": false,
  "summary": { "total": 3, "open": 2, "inProgress": 1, "done": 1, "plannedMinutes": 480, "actualMinutes": 55 },
  "items": [ { "day": "2027-03-09", "id": "…", "title": "Vitrin düzeni", "plannedStartAt": "…", "dueAt": "…", "startedAt": null } ] }
```

- `items` görev listesindeki görevin bütün alanlarını ve `day` alanını taşır; güne, sonra saate göre sıralıdır. `day`: sabit mesai ve tekrarlı görevde o gün, yoksa planlanan başlama, son zaman ya da açılış günüdür.
- `inProgress` sayısı `open` içindedir. `truncated: true` ise 2000 görevden fazlası vardır, aralığı daraltın.
- Tek kişinin haftası için aynı `membershipId` ile `GET /fixed-shifts`, `GET /shifts` ve bu ucu çağırın.

Hatalar: geçersiz gün, ters aralık ya da 62 günden uzun aralık `400`.

## 4. Vardiyanın kaynağı

`GET /shifts`, `POST /shifts` ve `PATCH /shifts/:id` yanıtında `source` gelir. Taslaklarda da vardır.

| `source` | Yazı |
|---|---|
| `MANUAL` | Elle |
| `SUGGESTION` | Öneri |
| `TEMPLATE` | Şablon |
| `COPY` | Hafta kopyası |
| `OPEN_SHIFT` | Açık vardiya başvurusu |
| `FIXED` | Sabit mesai |
| `null` | Eski kayıt; hiçbir şey yazmayın |

`proposedByName` (hazırlayan) ve `approvedByName` (yayınlayan) yalnız o şubede vardiya planlayana gelir, başkasında anahtar yoktur. Sabit mesaide ayrı bir onay olmadığından `approvedByName` `null` olur. Bilmediğiniz bir `source` gelirse hiçbir şey yazmayın.
