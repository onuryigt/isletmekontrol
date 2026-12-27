# Dış programdan kasa personeli; kasa ve adisyon hareketi okuma: ekran ve entegrasyon sözleşmesi

Sunucu hazır, ekran yapılmadı. Göç: `20270301280500_personel_dis_kod`. Bugünkü ekran ve anahtarlar değişmeden çalışır.

İnsan kaynakları ya da bordro programı kasa personelini kendi koduyla ekler, günceller, ayrılışını bildirir. Rapor programı kasadaki para hareketlerini ve adisyonda yapılan işlemleri okur.

## 1. Ekranda yapılacak

Ayarlar > Veri API'si, anahtar oluşturma. İki yeni izin; ikisi de kendiliğinden açılmaz, eski anahtarda kapalıdır.

| `dataGroups` | Yetenek bayrağı (`GET /api-access/keys`) | Ekranda |
|---|---|---|
| `STAFF_WRITE` | `acceptsStaffWrite: true` | "Kasa personeli ekler ve günceller"; yalnız `READ_WRITE` anahtarla (yoksa `400`) |
| `POS_ACTIVITY` | `acceptsPosActivity: true` | "Kasa ve adisyon hareketlerini okur"; yanında "İşi yapan personelin adı da görülür" deyin |

- `STAFF_WRITE` anahtarını yalnız kişileri ve satış ekranını yönetebilen (`MEMBER_MANAGE` ve `POS_MANAGE`) biri açar ve yeniler; yoksa `403 KEY_ABOVE_YOUR_RIGHTS`.
- Bu anahtar açan kişinin o anki yetkisiyle çalışır. Kişi ayrılır ya da yetkisi alınırsa yazma durur (`403 KEY_OWNER_RIGHTS`); yetkili biri anahtarı yenileyince sürer. Anahtar oluştururken bunu söyleyin.
- Dışarıdan eklenen kişinin PIN'i yoktur, kasaya giremez. Personel listesinde `hasPin: false` olan kişiye bugünkü "PIN ver" ekranı yeter.
- İşlem kayıtlarında kişi yerine anahtar görünür: `actorUserId` boştur, `meta.via: "API"`, `meta.keyName`, `meta.keyPrefix`.

## 2. Personel yazma

`Authorization: Bearer <anahtar>`. `API_ACCESS` ve `POS` modülleri açık olmalı.

`GET /v1/staff/roles` → `{ "roles": [{ "id": "…", "name": "Personel" }] }`: verilebilecek roller. Panel yetkisi taşıyan rol dışarıdan verilemez.

`POST /v1/staff`, bir istekte en çok 1000 kişi:

```json
{ "staff": [
  { "externalId": "IK-1", "fullName": "Deniz Kaya", "roleId": "…", "branchIds": ["…"], "hiredOn": "2027-01-05", "shiftEnabled": true },
  { "externalId": "IK-2", "leftOn": "2027-01-31", "leaveReason": "RESIGNED" }
] }
```

```json
{ "received": 2, "created": 1, "updated": 1, "unchanged": 0, "failed": 0,
  "results": [{ "externalId": "IK-1", "id": "…", "status": "CREATED" }, { "externalId": "IK-2", "id": "…", "status": "UPDATED" }] }
```

- `externalId` kişinin sizdeki kodudur, hesapta tektir. Kod kayıtlıysa kişi güncellenir, değilse eklenir. Yeni kişide `fullName`, `roleId` ve `branchIds` gerekir.
- Yalnız gönderilen alan değişir. `branchIds` tam listedir. `hiredOn: null` tarihi siler.
- `leaveReason`: `RESIGNED`, `DISMISSED`, `CONTRACT_END`, `MUTUAL`, `RETIRED`, `OTHER`; gönderilmezse `OTHER`. Ayrılan kişinin PIN'i ve gelecek vardiyaları silinir. Geri işe alma panelden yapılır.
- Panelde elle açılmış kasa personelini koda bağlamak için ilk istekte `id` de gönderin; kişinin PIN'i ve geçmişi kalır.
- `Idempotency-Key` gerekmez. Yanıt ulaşmazsa aynı isteği yeniden gönderin: yazılanlar `UNCHANGED` döner, kalanlar yazılır.
- Her kişi ayrı yazılır. Yapılamayan satır `FAILED`, `code` ve `message` ile döner, ötekiler yazılır. Güncellemede ad, rol ve şube; işe giriş ve mesai; ayrılış bu sırayla ayrı kaydedilir. Satır yarıda kalırsa düzeltip yeniden gönderin.
- Biçimi bozuk istek (bilinmeyen alan, yinelenen `externalId`) `400` alır ve hiçbiri yazılmaz. PIN alanı yoktur.
- 1000 yeni kişi denemede yaklaşık 28 saniye sürdü; istemcinin zaman aşımını en az 120 saniye verin.

| `code` | Ne demek |
|---|---|
| `VALIDATION` | Yeni kişide zorunlu alan eksik ya da tarih geçersiz |
| `TILL_ROLE_NOT_ALLOWED` | Rol kasa personeline verilemez |
| `TILL_BRANCH_INVALID`, `TILL_BRANCH_FORBIDDEN` | Şube yok, kapalı ya da anahtarı açanın yetkisi dışında |
| `TILL_STAFF_LIMIT` | Şubede en çok 100 etkin kasa personeli olur |
| `BRANCH_SCOPE` | Kişinin şubelerinden biri anahtarın dışında |
| `STAFF_PANEL_MEMBER` | Kişi panele e-postasıyla giriyor; dışarıdan değiştirilmez |
| `EXTERNAL_ID_CONFLICT` | Kod başka kişide ya da kişinin başka kodu var |
| `MEMBER_NOT_FOUND` | `id` bulunamadı ya da hiç yazılmamış kişinin ayrılışı geldi |
| `MEMBER_DEPARTED` | Ayrılışı kayıtlı kişi değiştirilmek istendi |

`GET /v1/staff` (`STAFF` izni) her kişide `externalId` de döner; dışarıdan yazılmadıysa `null`.

## 3. Hareket okuma

`GET /v1/cash-movements` ve `GET /v1/ticket-events`: `from`, `to` (şubenin saatiyle gün, en çok 93 gün), isteğe bağlı `branchId`, `limit` (en çok 200), `cursor`. Eskiden yeniye sıralıdır. Tutarlar para birimi cinsindendir.

```json
{ "id": "…", "branchId": "…", "sessionId": "…", "membershipId": "…", "staffName": "Selin Şef", "kind": "IN", "label": "Kasaya giriş", "direction": "IN", "amount": 500, "currency": "TRY", "reason": "Bozuk para", "at": "…" }
```

`kind`: `OPEN`, `IN`, `OUT`, `DROP`, `EXPENSE`, `EXPENSE_EDIT`, `EXPENSE_DELETE`, `HANDOVER`, `COURIER`, `COUNT`, `X`, `TILL_CLOSE`, `Z`, `DAY_REOPEN`, `RESOLVE`. `direction` yalnız parayı kasaya sokan ya da çıkaran satırda doludur. `EXPENSE_EDIT` giderin yeni tutarını taşır, eklenen para değildir. Satıştan gelen nakit burada yoktur; `GET /v1/pos/payments` verir. Satış yapmadan çekmece açma da burada yoktur. `COURIER`, kuryenin başka kasaya yazılmış satış nakdinin bu kasaya alınmasıdır; günün toplam nakdini değiştirmez.

```json
{ "id": "…", "ticketId": "…", "number": 128, "branchId": "…", "terminalId": "…", "membershipId": "…", "staffName": "Selin Şef", "type": "CANCEL_TICKET", "label": "Adisyon iptali", "amount": 251, "currency": "TRY", "reason": "Müşteri ayrıldı", "offline": false, "deviceAt": null, "at": "…" }
```

`amount` işlemin parasal etkisidir (iptal, zayi, ikram, indirim); etkisi yoksa `null`. `offline: true` ise işlem internet kesikken yapılmıştır: `deviceAt` cihazdaki anı, `at` sunucuya ulaştığı anı söyler. Kesintiden sonra eski işlemler yeni `at` ile gelir.

Müşteri adı, telefonu ve serbest notlar dönmez.
