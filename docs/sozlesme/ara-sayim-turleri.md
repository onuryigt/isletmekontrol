# Ara sayım: her ödeme türü ve onay. Ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Tutarlar kuruştur. Kurallar: `docs/pos-8.md` "Ara sayım". Göç: `20270301215000_ara_sayim_onayi`.

**Yetenek bayrağı:** `GET /pos/day-end` yanıtında `spotCountKinds` dizisi varsa sunucu türleri ve onayı bilir. Yoksa `counts` gönderilmez (eski sunucu `400` döner). Yalnız nakit gönderen bugünkü ekran ve yanıtı değişmedi.

## 1. Sayım (kasa)

`GET /pos/day-end` içinden okunacaklar:

```json
{ "canSpotCount": true, "spotCountKinds": ["CASH", "CARD", "MOBILE", "MEAL_CARD"], "spotCountsToDecide": ["uuid"] }
```

`spotCountKinds`: işletmenin kullandığı, sayılabilen türler. Olabilecek değerler `CASH`, `CARD`, `MOBILE`, `MEAL_CARD`, `ONLINE`, `OTHER`. Ekran bunların hepsini gösterir, hangisinde para beklendiğini söylemez. Cari, puan ve ödenmez sayılmaz.

`POST /pos/drawers/:id/spot-counts`

```json
{ "clientRequestId": "uuid", "sessionId": "uuid", "cash": 80000, "note": "Öğlen sayımı",
  "counts": [ { "kind": "CARD", "amount": 9000 }, { "kind": "MEAL_CARD", "amount": 10000 } ] }
```

- `cash` ya da `denominations` bugünkü gibi zorunludur; nakit `counts` içine yazılmaz (`400`).
- `counts` isteğe bağlıdır. Her tür en çok bir kez, `amount` tam sayıdır; iade satışı aştıysa eksi olabilir. Girilmeyen tür gönderilmez, `0` "saydım, sıfır" demektir.
- Bir türün birden çok yöntemi varsa (iki yemek kartı) toplamı yazılır.
- Aynı `clientRequestId` ilk kaydı döndürür.

`POS_REPORTS_VIEW` olana yanıt:

```json
{ "id": "uuid", "createdAt": "2027-03-01T11:00:00.000Z", "cash": 80000, "expected": 80000, "diff": 0, "courierOutside": 0, "totalDiff": -1000,
  "counts": [ { "kind": "CASH", "expected": 80000, "counted": 80000, "diff": 0 },
    { "kind": "CARD", "expected": 10000, "counted": 9000, "diff": -1000 },
    { "kind": "MEAL_CARD", "expected": 10000, "counted": null, "diff": null } ] }
```

`counted: null`: o türde para bekleniyor ama sayılmadı. "Sayılmadı" yazılır, farksız gibi gösterilmez; `totalDiff` içine girmez. Kökteki `expected` ve `diff` yalnız nakittir.

Yetkisi olmayana (kör sayım) yanıt:

```json
{ "id": "uuid", "createdAt": "...", "cash": 80000, "recorded": true, "counts": [ { "kind": "CASH", "counted": 80000 }, { "kind": "CARD", "counted": 9000 } ] }
```

Beklenen tutar, fark ve sayılmayan türün adı hiçbir uçta bu kişiye dönmez. Listede başkasının yaptığı sayımın `counts` alanı da gelmez; o satırda yalnız `cash` vardır.

Yalnız nakit sayıldıysa `counts` ve `totalDiff` hiç gelmez.

## 2. Liste

`GET /pos/day-end` `spotCounts` ve panelde `GET /pos-admin/drawers/:branchId` `sessions[].spotCounts` satırları aynı alanları taşır (`counts`, `totalDiff`, yetkiye göre). Karar verildiyse satırda ayrıca:

```json
{ "approval": { "decision": "REJECTED", "byName": "Mine Müdür", "at": "2027-03-01T11:20:00.000Z", "note": "Kart slibi 100 TL eksik" } }
```

`approval` yoksa karar bekliyordur. `note` yalnız `POS_REPORTS_VIEW` olana gelir. Karar gün sonunu, kasayı ve hiçbir tutarı değiştirmez; karar bekleyen sayım gün sonunu engellemez.

## 3. Karar

| Yer | Uç |
|---|---|
| Kasa | `POST /pos/drawers/spot-counts/:sayimId/decision` |
| Panel | `POST /pos-admin/drawers/:branchId/spot-counts/:sayimId/decision` |

```json
{ "decision": "APPROVED", "note": "İsteğe bağlı" }
```

Yanıt `{ "id": "uuid", "approval": { ... } }`. Aynı kişinin aynı kararı yinelenirse ilk karar `"duplicate": true` ile döner.

Düğme yalnız kimliği `spotCountsToDecide` içinde olan satırda gösterilir (kasa durumunda ve panel yanıtının kökünde bulunur). Liste şu kuralları zaten uygular: `POS_APPROVE` ve `POS_REPORTS_VIEW` birlikte gerekir; sayan kişi ve sayım anındaki kasiyer kendi sayımına karar veremez. Kasada yetkili kendi PIN'iyle giriş yapar; fark kasiyerin ekranında açılmasın diye kasiyerin oturumunda PIN'le onay yoktur. Kasa kapandıktan sonra da panelden karar verilebilir.

| Durum | Yanıt |
|---|---|
| Yetki eksik | `403 SPOT_COUNT_DECISION_NOT_ALLOWED`; panelde `POS_APPROVE` hiç yoksa ya da şube kişinin değilse kodsuz `403` |
| Sayan kişi ya da kasiyer | `403 SPOT_COUNT_SAME_PERSON` |
| Sayım yok, başka şubenin ya da hesabın | `404 SPOT_COUNT_NOT_FOUND`; panelde başka hesabın şubesi kodsuz `404` |
| Daha önce karar verilmiş | `409 SPOT_COUNT_DECIDED` (`decision`, `byName`, `at`) |
| Ret gerekçesiz | `422 REASON_REQUIRED` |

`message` kişinin dilindedir, olduğu gibi gösterilebilir.
