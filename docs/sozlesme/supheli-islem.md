# Şüpheli işlem: ikram, ödenmez, alıcı ve sapma. Ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Kurallar `docs/asama-37.md` içindedir. Yanıtlarda tutar kuruş, `PUT` gövdesinde TL'dir (var olan uçla aynı).

**Yetenek bayrağı:** `GET /sales-alerts/settings` yanıtındaki `defaults.treatEnabled` alanının varlığıdır. Alan yoksa sunucu eskidir; aşağıdakilerin hiçbiri gösterilmez.

**Önce yapılacak:** `SuspiciousKind` türüne ve rozet adlarına `UNPAID` ("Ödenmez") ile `TREAT` ("İkram") eklenir. Kurallar kapalı başladığı için bugünkü ekran bu türleri görmez; kuralı açan alan, rozet eklenmeden yayımlanmamalıdır.

## 1. Şube kuralları

`GET /sales-alerts/settings` (`SALES_VIEW`), şube satırına eklenenler:

```json
{ "defaults": { "treatEnabled": false, "treatMinTotal": 0, "unpaidEnabled": false, "unpaidMinTotal": 0 },
  "branches": [ { "branchId": "uuid", "canManage": true,
    "rules": { "treatEnabled": true, "treatMinTotal": 5000, "unpaidEnabled": false, "unpaidMinTotal": 0 },
    "notifyMemberIds": ["uuid"], "activeRecipientCount": 1 } ] }
```

- `notifyMemberIds` boşsa bildirim şubenin satışlarını gören herkese gider; o zaman `activeRecipientCount` `null` olur.
- `activeRecipientCount: 0` ise seçilen hiç kimse artık şubeyi göremiyordur ve **bildirim kimseye gitmez**. Ekran bunu uyarı olarak göstermelidir.

`GET /sales-alerts/settings/:branchId/recipients` (`SALES_MANAGE`):

```json
{ "branchId": "uuid", "everyone": false, "members": [
  { "membershipId": "uuid", "name": "Ayşe", "roleName": "Şube Müdürü", "selected": true, "canReceive": true } ] }
```

`canReceive: false`: daha önce seçilmiş, yetkisi bitmiş kişi. Kaydederken listeden çıkarılır, yoksa `400` döner.

`PUT /sales-alerts/settings/:branchId` (`SALES_MANAGE`), bütün alanlar isteğe bağlıdır, gönderilmeyen değişmez:

```json
{ "treatEnabled": true, "treatMinTotal": 50, "unpaidEnabled": true, "unpaidMinTotal": 40, "notifyMemberIds": ["uuid"] }
```

Yanıt: `{ "branchId", "custom": true, "rules", "notifyMemberIds" }`. `notifyMemberIds: []` seçimi kaldırır, en çok 50 kişi. `DELETE` kurallarla birlikte alıcı seçimini de siler.

## 2. Liste, özet ve dosya

- `GET /sales-alerts`: `kind` süzgecine `TREAT` ve `UNPAID` eklendi. Satırda `kinds` (bütün türler; `kind` ilkidir), `treatValue`, `unpaidValue`. Bir fişte birden çok rozet gösterilebilir.
- `GET /sales-alerts/summary`: toplam, şube ve personel satırlarında `treatCount`, `treatTotal`, `unpaidCount`, `unpaidTotal`. Tamamı ödenmezle kapanan fiş ikisinde de sayılır; ikisi toplanmaz.
- `GET /sales`, `GET /sales/:id`: `flags` içinde aynı türler.

## 4. Hata kodları

| Durum | Ne zaman |
|---|---|
| `400` | Geçersiz tutar, `historyDays` aralık dışı, seçilen kişi bu şubenin satışlarını görmüyor (`message` gösterilir) |
| `403` | `SALES_VIEW` / `SALES_MANAGE` yok ya da şube kişinin kapsamında değil |
| `403 MODULE_DISABLED` | Satışlar modülü kapalı |
| `404` | Şube bu hesapta yok |

## 5. Bildirim

Tür yine `SALES_SUSPICIOUS`, bağlantı bugünkü gibidir. Başlık "Merkez: ikram yapıldı", gövde "Fiş 12 · 100 TL · ikram 90 TL · Ali".
