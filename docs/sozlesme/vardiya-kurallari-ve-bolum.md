# Vardiya kuralları, öneriler, izin reddi ve bölümler: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran ve eski cihaz değişmeden çalışır: yeni alanların hepsi isteğe bağlı, varsayılanlar bugünkü davranıştır. Her konunun bayrağı yanıttaki yeni alandır; alan yoksa eski sunucudur, konu gösterilmez.

| Konu | Bayrak |
|---|---|
| Haftalık sınırda engel | `GET /planning/rules` yanıtında `weeklyMode` |
| Günlük sınırda engel | aynı yanıttaki `dailyMode` |
| Hazır vardiya önerisi | aynı yanıttaki `weeklyMode` (birlikte geldi) |
| Öneriyi yeniden açma | `GET /shift-suggestions` satırında `canReopen` |
| Ret nedeni zorunluluğu | `GET /leave-settings` yanıtında `rejectReasonRequired` |
| Bölümler | `GET /attendance/me` içinde `branches[].departments` |

## 1. İstasyon dışı uyarı ve haftalık sınır

`GET /planning/rules?businessId=` (`SHIFT_MANAGE`) ve `PUT /planning/rules` (`BUSINESS_UPDATE`) alanlarına `weeklyMode` eklendi: `"WARN"` (varsayılan) ya da `"BLOCK"`. `PUT` içinde gönderilmezse kayıtlı değer kalır; bu yüzden yeni ekran her kayıtta göndersin.

```json
{ "businessId": "…", "minRestHours": 11, "restMode": "WARN", "maxConsecutiveDays": 6, "consecutiveMode": "WARN", "weeklyMode": "BLOCK" }
```

- `dailyMode` günlük sınır için aynı seçimdir (`issues[].kind = "DAILY_HOURS"`). Sınır yalnız kişi ya da rol sınırlarındaki `dailyMaxMinutes`'tır; aynı güne başlayan vardiyalar toplanır. Gönderilmezse kayıtlı değer kalır. Açık vardiya seçimi, vardiya talebi onayı, taslak onayı ve şablon da uyar; zaten aşmış günde uzamayan değişiklik engellenmez.
- `BLOCK` iken sınırı (işletme, rol ya da kişi sınırının darı) aşan vardiya `allowWarnings` ile de yazılmaz: `409 SHIFT_CONFLICT`, `issues[].kind = "WEEKLY_HOURS"`, `severity = "BLOCK"`.
- Aynı engel taslakta, taslak onayında, öneri uygulamada, sabit mesaide, açık vardiya seçiminde ve vardiya talebi onayında (`409`, yalnız ileti) geçerlidir. Açık vardiya başvurusunun `conflict` alanı nedeni önceden söyler. Şablon ve hafta kopyasında sınırı aşan satır açık vardiya olur, `reason` dolar.
- `PATCH /shifts/:id` yeni kod: `409 SHIFT_CHANGED`, vardiya siz kaydederken başka birine geçti; ileti gösterilir, liste yenilenir.
- Sınırı zaten aşmış haftada notu değiştirmek ve vardiyayı kısaltmak serbesttir.
- Yeni uyarı türü `STATION`: vardiyanın istasyonu, kişinin ya da rolünün istasyonları dışında. Hep uyarıdır; bugünkü "yine de yaz" akışı (`409 SHIFT_WARNING`, sonra `allowWarnings: true`) aynen işler. Sınırı ya da istasyonu olmayan vardiyada sorulmaz.
- `POST /shifts/check` isteğe bağlı `stationId` alır; gönderilirse uyarı kaydetmeden önce görünür.

```json
{ "statusCode": 409, "code": "SHIFT_WARNING", "message": "Ali Merkez şu istasyonlarda çalışıyor: Bar.", "issues": [{ "kind": "STATION", "severity": "WARN", "message": "…" }] }
```

Ekranda: planlama kuralları sayfasına "Haftalık sınır aşılınca: Uyar / Engelle" seçimi. Uyarı etiketine `STATION` → "İstasyon dışı".

## 2. Hazır vardiya önerisi

`GET /planning/quick-shifts/suggestions?businessId=` (`SHIFT_MANAGE`). Son 8 haftada en az iki kez yazılmış saat aralıklarından en sık beşi, çoktan aza. Aynı saatte açık hazır vardiya varsa gelmez. Yalnız kişinin planladığı şubelerin vardiyaları sayılır; kapsam dışı işletmede liste boştur.

```json
{ "businessId": "…", "weeks": 8, "since": "2026-11-09", "items": [{ "startMinute": 1080, "endMinute": 120, "start": "18:00", "end": "02:00", "overnight": true, "durationMinutes": 480, "count": 14 }] }
```

Ekranda: hazır vardiyalar listesinin altında "Sık kullandığınız saatler". Dokununca ad sorup `POST /planning/quick-shifts` ile ekleyin, listeyi yenileyin. Eklemek işletme genelinde planlama yetkisi ister (`403`); yetkisi olmayana öneriyi göstermeyin.

## 3. Eski öneriyi yeniden taslağa açma

`POST /shift-suggestions/:id/reopen` (`SHIFT_MANAGE`, gövdesiz, `200`). Yayınlanmış, taslağa yazılmış ya da geri alınmış öneri açılabilir. Eski kayıt değişmez, yeni bir uygulama kaydı oluşur ve o kayıt `undo` ile geri alınır. Bildirim gitmez.

```json
{ "id": "…", "target": "draft", "created": 12, "minutes": 5760, "notified": false, "warnings": [], "warningCount": 1, "reopenedFrom": "…",
  "skippedCount": 1, "skipped": [{ "id": null, "membershipId": "…", "personName": "Ece Yılmaz", "startsAt": "…", "endsAt": "…", "reason": "Ece Yılmaz: o tarihte onaylı izinde (12 Oca)." }] }
```

- Saati geçen, izinli, çakışan, taslağı duran, şubeden ayrılan kişinin ya da kapanan istasyonun hücresi dışarıda kalır; nedeni `skipped[].reason` içindedir (en çok 100 satır, toplam `skippedCount`). Hiçbiri yazılamazsa `created: 0`, `id: null`.
- `409 SUGGESTION_TOO_OLD`: 8 haftadan eski. `404`: kayıt yok ya da şube kapsam dışında.
- `GET /shift-suggestions` satırında `canReopen`: son 8 haftadan ve en az bir hücresi ileride.
- `canUndo`: hâlâ duran ve değişmemiş vardiyası (yayınlandıysa başlamamış) olan, haftanın en yeni uygulamasında `true`; başka haftanın önerisi etkilemez. `undo` aynı kuralı kullanır. Geri alınacak vardiyası kalmayan uygulama öncekini kilitlemez; `undo` o kayıtta `409` "Geri alınacak vardiya kalmadı." döner ve durum değişmez.
- `POST /shift-suggestions/preview` yanıtında `counts.unmetTargets`: öneriyle de haftalık hedefi dolmayan kişi sayısı. `counts.quickShifts` 0 ise özet önce hazır vardiya eklenmesini söyler.

## 4. İzin reddinde neden

- Reddederken yazılan `note` personelin bildiriminde "Neden: …" olarak gider (onayda "Not: …"). Bu bugünkü ekranda da geçerlidir.
- `GET /leave-settings` yanıtında `rejectReasonRequired` (varsayılan `false`). `PUT /leave-settings` ile `{ "rejectReasonRequired": true }` gönderilir (hesap kapsamında `LEAVE_MANAGE`). Gönderilmezse değişmez; `reset` bu ayara dokunmaz.
- Açıkken nedensiz ret: `400 LEAVE_REJECT_REASON_REQUIRED`, talep bekler. `POST /leaves/:id/decide` ve `POST /approvals/decide` için aynıdır; `POST /approvals/bulk` içinde ilgili satır `ok: false` ve iletiyle döner. Onayda not isteğe bağlı kalır.
- `GET /leaves` satırında ve `GET /approvals` kaleminde `rejectReasonRequired` vardır; ret penceresi buna bakar, ayrı istek gerekmez.

```json
{ "statusCode": 400, "code": "LEAVE_REJECT_REASON_REQUIRED", "message": "İzni reddederken nedenini yazın." }
```

Ekranda: ret penceresinde "Neden" alanı; `rejectReasonRequired` ise boşken "Reddet" kapalı. Toplu rette tek neden sorulur, `note` olarak gider. Ayar anahtarı izin ayarlarında durur. **Ret pencereleri neden sormadan bu ayarı ekrana koymayın**: bugünkü pencereler nedensiz gönderir ve ayar açıkken hata alır. Ekran yayımlanınca varsayılan ayrı bir geçişle `true` yapılabilir.

## 5. Bölümler

Bölüm işletmeye bağlıdır (mutfak, servis). İstasyondan ayrıdır: istasyon planda nerede duracağını, bölüm çalışılan sürenin nereye yazılacağını söyler.

| Uç | Yetki | Not |
|---|---|---|
| `GET /departments?businessId=&archived=` | `ATTENDANCE_VIEW` ya da `BUSINESS_UPDATE` | kapsam dışında boş liste |
| `POST /departments` `{ businessId, name }` | `BUSINESS_UPDATE` | ad 1-60 karakter, en çok 50 bölüm |
| `PATCH /departments/:id` `{ name?, sortOrder? }` | `BUSINESS_UPDATE` | |
| `POST /departments/:id/archive`, `/restore` | `BUSINESS_UPDATE` | arşivdeki eski kayıtta adıyla kalır |

```json
{ "id": "…", "businessId": "…", "name": "Mutfak", "sortOrder": 0, "archived": false }
```

Aynı ad `409 NAME_TAKEN`; başka hesabın ya da kapsam dışının bölümü `404`; kapsayıp düzenleyemeyen `403`.

**Giriş.** `GET /attendance/me` → `branches[].departments: [{ id, name }]`. Boşsa bölüm sormayın. Doluysa seçimi `POST /attendance/clock-in`, `/attendance/qr` ya da `/attendance/code` gövdesinde `departmentId` olarak gönderin. İkinci onayda (`CONFIRM_REQUIRED`) yinelenen isteğe de koyun. Çıkışta ve molada yok sayılır.

**Girişten sonra.** `POST /attendance/department` `{ "departmentId": "…" }` (`null`: bölümsüz; `200`, kayıt döner). Girişten sonraki 10 dakika açıktır. QR okutunca önce girişi yapıp bölümü sonra sormak en hızlısıdır; satış terminalinden giren de buradan seçer.

| Kod | Anlamı |
|---|---|
| `400 DEPARTMENT_NOT_FOUND` | bölüm kapanmış ya da bu şubenin değil: `me`'yi yenileyin, girişi bölümsüz yineleyin |
| `409 NOT_IN` | açık giriş yok |
| `409 DEPARTMENT_CHOICE_CLOSED` | 10 dakika geçti; yönetici düzeltir |

**Kayıtlar.** Bütün giriş kayıtlarında `departmentId` ve `departmentName` (yoksa `null`). Yönetici `POST /attendance` ve `PATCH /attendance/:id` içinde `departmentId` gönderebilir; `null` kaldırır, gönderilmezse değişmez. Yalnız bölüm değişirken neden istenmez; düzeltme geçmişindeki `oldValues.department` / `newValues.department` bölüm adıdır. Neden yazılmadıysa `reason` hazır metindir ("Bölüm güncellendi", "Not güncellendi", "Yönetici kaydı elle ekledi") ve istek dilinde gelir; ekran yeniden çevirmez.

**Rapor.** `GET /reports/working-hours`: her satırda ve raporun kökünde `departments`. Dönemde hiç bölüm seçilmemişse boştur. Bölümsüz süre `departmentId: null` ile en sondadır. Doluysa bölümlerin dakikaları kişinin ve raporun toplamına eşittir. Kökte ayrıca `people` vardır.

```json
{ "rows": [{ "personName": "Ali Kaya", "activeMinutes": 540, "departments": [
    { "departmentId": "…", "departmentName": "Mutfak", "recordCount": 1, "presenceMinutes": 270, "breakMinutes": 30, "activeMinutes": 240 },
    { "departmentId": null, "departmentName": null, "recordCount": 1, "presenceMinutes": 300, "breakMinutes": 0, "activeMinutes": 300 }] }],
  "departments": [{ "departmentId": "…", "departmentName": "Mutfak", "recordCount": 1, "presenceMinutes": 270, "breakMinutes": 30, "activeMinutes": 240, "people": 1 }] }
```

Excel dosyasına "Bölüm bazında" sayfası eklenir (bölüm kullanıldıysa). CSV değişmedi. Bir kayıt tek bölüme yazılır: gün içinde bölüm değiştiren kişi çıkıp yeniden girer.
