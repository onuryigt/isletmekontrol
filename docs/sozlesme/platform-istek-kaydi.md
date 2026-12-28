# Yemek platformu istek kaydı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. "Sipariş neden gelmedi", "onay neden gitmedi" sorusunun yanıtı: platforma giden her isteğin saati, siparişi ve sonucu.

Yetenek bayrağı: `GET /pos/delivery-platforms` → `requestLog: true`. İzin: `POS_MANAGE`; kişi yalnız yetkili olduğu şubeleri görür.

## `GET /pos/delivery-platforms/requests`

| Parametre | Açıklama |
|---|---|
| `from`, `to` | Gün, İstanbul saatiyle, iki uç dahil. Boşsa son 30 gün |
| `branchId`, `platform` | Tek şube, tek platform; yetkisiz şube `404` |
| `kind` | Aşağıdaki türlerden biri |
| `result` | `ok` ya da `error` |
| `order` | Platformdaki sipariş numarası, tam |
| `page`, `pageSize` | `pageSize` 1-100, varsayılan 50 |

```json
{
  "from": "2027-03-01", "to": "2027-03-30", "page": 1, "pageSize": 50, "total": 2, "errors": 1, "retentionDays": 30,
  "kinds": [{ "kind": "TEST", "label": "Bağlantı sınaması" }],
  "items": [{
    "id": "uuid", "branchId": "uuid", "branchName": "Kadıköy", "platform": "GETIR", "kind": "ORDERS", "kindLabel": "Siparişleri alma",
    "ok": false, "code": "HTTP_503", "reason": "Platform isteği 503 koduyla geri çevirdi.", "orders": [],
    "durationMs": 212, "repeats": 14, "firstAt": "2027-03-10T09:00:00.000Z", "lastAt": "2027-03-10T09:07:00.000Z"
  }]
}
```

- `kind`: `TEST`, `ORDERS`, `CANCELLATIONS`, `ACCEPT`, `REJECT`, `STATUS`, `HISTORY`, `REFUNDS`, `COURIER`. Süzgeç seçenekleri ve adları `kinds` ile gelir.
- `reason` ve etiketler istek dilindedir. Kararı `code` ile verin: `TIMEOUT`, `UNREACHABLE`, `HTTP_<kod>`, `INVALID_REPLY`, `TEST_FAILED`, `REFUSED` (kendi kuralımız, örneğin eşlenmemiş ürün), `NOT_SAVED` (sipariş geldi, biz kaydedemedik), `ERROR`.
- Aynı sonuç yinelenirse satır çoğalmaz: `repeats` artar, `lastAt` ilerler. Bir satır en çok bir gün sayar. Ekranda "14 kez, 12.00 - 12.07" gibi gösterin.
- `total` ve `errors` satır sayısıdır, deneme sayısı değildir.
- Sipariş getirmeyen başarılı sorgu yazılmaz; hatadan sonraki ilk başarılı sorgu yazılır, düzelme böyle görünür.
- Kayıt satışı bekletmez; istek bittikten hemen sonra yazılır. 30 gün sonra silinir.
- Müşteri, adres, tutar, bağlantı anahtarı ve platformun ham yanıtı saklanmaz.

Gerçek platform hesabıyla denenmedi.
