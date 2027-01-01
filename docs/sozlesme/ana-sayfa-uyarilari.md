# Ana sayfa uyarıları ve kartları: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yazan uç yoktur, üçü de okur. Tutarlar kuruş, zamanlar UTC'dir. Bugünkü ekran hiçbir değişiklik yapmadan aynen çalışır.

## 1. Uyarının ayrıntısı

`GET /overview/today?branchId=uuid&detail=true`

**Yetenek bayrağı:** yanıtın kökündeki `attentionDetail`. Alan yoksa sunucu eskidir ve `detail` gönderilirse `400` döner; bu yüzden önce `detail` olmadan gelen yanıtta alanın var olduğuna bakılır. `detail` verilmezse `false` gelir, satırlar ve türler eskisi gibidir.

`detail=true` iken en çok 50 satır gelir (`detail` olmadan 8); panel kalanını "Hepsini göster" ile açar. Ayrıca:

| Tür | Ek alan | İzin (yönetici kapsamı) | Satır |
|---|---|---|---|
| `POS_TREAT_RATE` | `receipts` | `POS_REPORTS_VIEW` | şube başına bir |
| `POS_LONG_OPEN` | `receipts` | `POS_REPORTS_VIEW` | şube başına bir |
| `SALE_CANCELLED` (yeni) | `receipts` | `SALES_VIEW` | şube başına bir |
| `RECIPE_UNIT` (yeni) | `recipes` | `STOCK_VIEW` ya da `STOCK_MANAGE` | işletme başına bir; `branchId` null |

İzni ya da şubesi tutmayan kişiye satırın kendisi gelmez; ekran ayrıca bir şey gizlemez.

```json
{ "asOf": "2027-03-01T10:00:00.000Z", "presence": null, "attentionDetail": true,
  "attention": { "total": 2, "items": [
    { "id": "POS_TREAT_RATE:<şube>", "kind": "POS_TREAT_RATE", "severity": "warning", "branchId": "uuid", "branchName": "Merkez",
      "at": "2027-03-01T10:00:00.000Z", "link": "/panel/satis-ekrani/kasa?sube=uuid", "data": { "count": 0, "minutes": 720, "ratio": 23.1 },
      "receipts": { "total": 14, "items": [
        { "kind": "TREAT", "saleId": "uuid", "ticketId": "uuid", "receiptNo": "42", "tableName": "Masa 1", "personName": "Mine Müdür", "staffName": "Ali Kasa",
          "at": "2027-03-01T09:40:00.000Z", "minutes": null, "amount": 30000, "currency": "TRY", "reason": "İşletme ikramı", "link": "/panel/fisler?fis=uuid" } ] } },
    { "id": "recipe-unit:<işletme>", "kind": "RECIPE_UNIT", "severity": "warning", "branchId": null, "branchName": null,
      "at": "2027-03-01T10:00:00.000Z", "link": "/panel/stok/receteler",
      "data": { "count": 1, "recipeName": "Latte", "productName": "Süt", "businessId": "uuid", "businessName": "Kafe" },
      "recipes": { "total": 1, "items": [
        { "recipeId": "uuid", "recipeName": "Latte", "recipeKind": "MENU", "optionName": null, "productId": "uuid", "productName": "Süt",
          "quantity": 200, "unit": "ml", "stockUnit": "kg", "reason": "FAMILY" } ] } } ] } }
```

`receipts` ve `recipes` en çok 10 satır taşır; `total` hepsinin sayısıdır, fazlası "ve 4 fiş daha" diye yazılır. Alan yoksa satır bugünkü gibi çizilir.

**Fiş satırı.** `kind`: `TREAT` ikram, `OPEN` açık adisyon, `CANCELLED` iptal, `CANCELLED_AFTER_CLOSE` kapandıktan sonra iptal.

- `personName`: ikram eden, iptal eden ya da masanın garsonu. Birden çok kişi virgülle yazılıdır. Dış kasa bildirmediyse null: "yapan bilinmiyor" yazılır, yerine `staffName` konmaz.
- `staffName`: adisyonu açan ya da fişi kesen. `personName` ile aynıysa bir kez yazılır.
- `tableName` null: masasız. `minutes` yalnız `OPEN` satırında doludur.
- `amount`: ikramda ikramın değeri, ötekilerde fişin tutarı. Her satır kendi `currency` birimiyle yazılır, satırlar toplanmaz.
- `reason` kullanıcının yazdığı metindir, çevrilmez.
- `link` null ise satır tıklanmaz (kişinin satışları görme yetkisi yok ya da adisyonda henüz kalem yok).

Sıra sunucudan gelir: ikramda büyük tutar, açık adisyonda en eski, iptalde en yeni üsttedir.

`SALE_CANCELLED` şubenin bugünkü iş gününe ait ya da bugün iptale dönmüş (en çok 14 gün önceki), yöneticinin henüz incelemediği fişlerdir. Dış kasa bağlanırken geçmişten iptal olarak aktarılan fişler girmez. Hangi iptalin sayılacağını var olan Şüpheli işlem ayarı belirler (`/panel/fisler?sekme=supheli`). Fiş orada incelenince satır düşer. `data.count` fiş sayısıdır.

**Reçete satırı.** Düşülen miktar yanlıştır, reçete açılıp birimi düzeltilerek kaydedilince satır düşer. Aynı reçete birkaç satırda geçebilir; `data.count` reçete sayısı, `recipes.total` satır sayısıdır.

- `FAMILY`: "Latte reçetesinde Süt ml olarak girilmiş, ürünün stok birimi kg."
- `AMOUNT`: birim çevrilebilir ama ürünün stok birimi sonradan değişmiş; "Börek reçetesindeki Un miktarı eski birimde kalmış. Reçeteyi açıp kaydedin."
  Yeni birim değişikliklerinde sunucu miktarı kendisi çevirir ([stok-birimi-degisimi](stok-birimi-degisimi.md)); bu neden yalnız eskiden bozulmuş satırda kalır.

`optionName` doluysa satır o seçeneğindir. `recipeKind`: `MENU` ya da `SEMI` (yarı mamul).

Hatalar: `detail` değeri `true` ya da `false` değilse `400`; `branchId` bu hesapta yoksa `404`.

## 2. Satış kartı: saatlik dağılım ve açık masa

`GET /overview/period?preset=last7&businessId=uuid&branchId=uuid` yanıtına iki alan eklendi. **Alanın varlığı yetenek bayrağıdır.**

```json
{ "sales": { "total": { "net": 1605500 }, "hourly": [ { "hour": 9, "net": 1505500, "receipts": 42, "previousNet": 400000 } ] },
  "openNow": { "tables": 3, "tickets": 6 } }
```

- `sales.hourly` her dönemde 24 satırdır (`hour` 0-23, şubenin saatiyle). `net` toplamı `sales.total.net`, `receipts` toplamı `sales.total.receipts`, `previousNet` toplamı `sales.total.previousNet` değerine eşittir. İadesi satışından çok olan saatte `net` eksi olabilir.
- Birden çok para birimi varsa `sales` bugünkü gibi null gelir, saatlik dağılım da yoktur.
- `openNow` seçilen dönemden etkilenmez; başlığı "Şu an açık masa" olmalı, dönem adı yazılmamalı. `tables` masa, `tickets` masasız olanlar dahil adisyon sayısıdır. Satış görme yetkisi yoksa null gelir. Şube ve işletme süzgeci uygulanır.
- Saatlik rapora bağlantı aynı tarihleri taşır: `period.from` ve `period.to`.

Hata kodları değişmedi: satış ve maliyet yetkisi yoksa `403`, başka hesabın şubesi `404`, geçersiz dönem `400`.

## 3. Ekip kartı

`GET /overview/team?day=2027-03-01&branchId=uuid` yanıtına eklenenler. **Alanın varlığı yetenek bayrağıdır.**

```json
{ "shifts": [ { "personName": "Ali Garson", "state": "ON_BREAK",
    "break": { "startedAt": "2027-03-01T09:00:00.000Z", "limitMinutes": 15, "over": true, "overMinutes": 25 } } ],
  "unplanned": [ { "personName": "Mine Müdür", "onBreak": false, "break": null } ],
  "tasks": { "done": 2, "completed": [
    { "id": "uuid", "title": "Dolap ısısı", "branchName": "Merkez", "completedAt": "2027-03-01T08:10:00.000Z", "completedByName": "Mine Müdür", "note": "Dolap 4 derece" } ] } }
```

- `break` yalnız süren molada doludur (`ATTENDANCE_VIEW`). `over: true` iken satır kırmızı olur: "Molada, 25 dakika aştı". Rengi tek işaret yapmayın, yazı da kalmalı.
- `tasks.completed` günün en son biten en çok 20 görevidir; toplamı `tasks.done` verir (`TASK_VIEW`). `completedByName` kişi hesaptan ayrıldıysa null, `note` açıklama yazılmadıysa null olur.
