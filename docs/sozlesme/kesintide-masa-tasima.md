# Kesintide masa taşıma

`kesinti-islemleri.md` 9. adımının sunucu kısmı. Kapalı gelir; satış ekranı gelmeden panelde gösterilmez.

## Ayar ve bayrak

- `PUT /pos/settings` → `offline.moveTable` (boolean, varsayılan `false`). `GET` yanıtında `offline.moveTable` yoksa sunucu eskidir; alan gösterilmez ve gönderilmez.
- `GET /pos/terminal/ops` → `offlineOps: { moveTable, soleTerminal }`. Alan yoksa taşıma kapalıdır.
  - `moveTable`: çevrimdışı satış ve bu ayar birlikte açık.
  - `soleTerminal`: şubede kaldırılmamış başka satış kasası yok.
- Ekran taşımayı yalnız `moveTable` doğruysa ve (ana kasaya ulaşılıyorsa ya da `soleTerminal` doğruysa) açar. Kişinin onay gerektirmeyen `can.moveTable` yetkisi olmalıdır: onay kesintide alınamaz.

## İstek

Kuyruktaki komut, bugünkü `MOVE_TABLE` ile aynı uçlardan gider (`/pos/replay`, `/pos/hub/replay`):

`{ clientOpId, version, type: "MOVE_TABLE", tableId, fromTableId, offline: true, clientAt }`

`fromTableId`: taşırken ekranda görünen masa, masasız adisyonda `null`. Adisyon o arada başka kasada taşınmışsa 409 `POS_TABLE_MOVED`. Yalnız `offlineOps` görülen sunucuya gönderilir (eskisi bilinmeyen alanı reddeder). İnternet varken de kullanılabilir, zorunlu değildir.

## Dönüşte uygulanamayan taşıma

`offline: true` taşıma kalıcı bir nedenle uygulanamazsa kuyruğu durdurmaz:

`{ opId, status: "ok", ticket, dropped: { code, message } }`

- Adisyon eski masasında kalır. Ekran kaydı düşürür, `dropped.message` metnini gösterir ve eşitleme günlüğüne yazar.
- Görülebilen kodlar: `TABLE_OCCUPIED`, `POS_TABLE_MOVED`, `POS_TABLE_SAME`, `POS_AREA_HIDDEN`, `POS_APPROVAL_REQUIRED`, `POS_NO_APPROVER`, `TICKET_LOCKED`, `TICKET_CLOSED`, `POS_TABLE_SALES_OFF`. Bilinmeyen kod da aynı biçimde ele alınır.
- **Dolu masa:** `TABLE_OCCUPIED` yalnız kasada çoklu adisyon kapalıyken döner; açıkken taşıma dolu masaya da uygulanır, bugünkü gibi. Aynı masa `POS_TABLE_SAME`. Masasız satışa geri taşıma `MOVE_TABLE` ile yapılamaz; `tableId` boşsa `POS_COMMAND_INVALID` ile düşer, ekran bu seçeneği sunmaz.
- Aynı paketteki sonraki işlemler sürer. Cihaz onların `version` değerini taşıma uygulanmış gibi yazar; sunucu düşen her taşıma için bir eksiltir. Sonraki pakette `ticket.version` esas alınır.
- `TICKET_VERSION`, oturum (401), zaman aşımı ve sunucu hataları `error` kalır: taşıma, güncel sürümle ve aynı `clientOpId`, `fromTableId` ile yeniden gönderilir.
- **A→B→C:** aynı pakette A→B düşerse sunucu B→C'nin `fromTableId` değerini gerçek masayla (A) değiştirir; adisyon C'ye gider. Yalnız adisyon hâlâ ilk taşımanın çıkış masasındaysa; bu arada başka kasada taşınmışsa (`POS_TABLE_MOVED`) sonraki taşımalar da düşer, o kasanın kararı kalır. Ayrı pakette aynı kuralı ekran uygular: `ticket.tableId` düşen taşımanın `fromTableId` değerine eşitse kuyruktaki sonraki taşımanın `fromTableId` değerini onunla yeniler, değilse dokunmaz. `fromTableId` işlem imzasına girer: ana kasaya imzalı verilmiş işlemin içeriği değiştirilmez, o taşıma düşer. Nakit iki durumda da işlenir.
- **Yanıt kaybı:** `dropped` saklanmaz ve ayrı bir durum sorgusu yoktur. Aynı paket yeniden gönderilir: uygulanmış işlemler `duplicate` olur, düşmüş taşıma baştan denenir. Adisyon kapanmışsa yeniden `dropped` döner. Açıksa ve sürümü ilerlemişse `TICKET_VERSION` gelir; ekran güncel sürümle, aynı `fromTableId` ile yeniden gönderir. Güncel masa her yanıtta `ticket.tableId`.
- `/pos/tickets/:id/commands` ucunda davranış değişmez: hata döner.

## Ana kasa

`/pos/hub/replay`, `offline: true` ve `approval` taşımayan `MOVE_TABLE` işlemini kabul eder; ötekiler 422 `HUB_ONLINE_ONLY`. `fromTableId` imzaya girer. Yerel ağda dolu masayı ana kasa kendi listesinden denetler ve ikinci kasa komutu yalnız bunu bildiğini söyleyen ana kasaya gönderir (`caps`), ekran işi.

Birleştirme, ürün taşıma ve onaylı taşıma kesintide kapalı kalır. Kodda denendi: `test/pos-kesintide-masa-tasima.e2e-spec.ts`. Gerçek iki kasa ve gerçek kesinti denenmedi.
