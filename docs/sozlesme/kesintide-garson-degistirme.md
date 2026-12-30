# Kesintide garson değiştirme

İnternet yokken adisyonun garsonu değiştirilir; tek kasada ve ana kasalı şubede. `kesintide-masa-tasima.md` ile aynı yol, yeni ayar ve göç yok.

## Bayrak

`GET /pos/terminal/ops` → `offlineOps.setWaiter`: çevrimdışı satış açıksa `true`. Alan yoksa sunucu eskidir, işlem kapalı kalır.

## Kim kullanır

- Atama yetkisi (`can.assignWaiter`) ve bütün adisyonları görme yetkisi (`can.viewAllTickets`) olan kişi herkesi seçer. Ötekiler yalnız kendini seçer: hesabı devredip göremeyen kişinin arkadan gelen ödemesi dönüşte takılırdı.
- Çevrimiçiyken davranış değişmez.

## İstek

Kuyruktan `/pos/replay` ya da `/pos/hub/replay` ile gider:

`{ clientOpId, version, type: "SET_WAITER", membershipId, offline: true, clientAt }`

Seçilen kişinin adı (`waiterName`) yalnız cihazda ve yerel ağda gösterim içindir; imzaya ve sunucuya gitmez.

## Dönüşte uygulanamazsa

Kalıcı ret (`POS_WAITER_INVALID`, `POS_ASSIGN_NOT_ALLOWED`, `TICKET_LOCKED`, `TICKET_CLOSED` gibi) kuyruğu durdurmaz: `{ opId, status: "ok", ticket, dropped: { code, message } }`. Garson eskisi kalır, kasa nedeni gösterir ve günlüğe yazar, aynı paketteki taşıma ve nakit sürer. `TICKET_VERSION`, oturum ve sunucu hataları `error` kalır, yeniden denenir. İki kasa ayrı kişi seçtiyse sunucuya son ulaşan geçerlidir.

## Ana kasa

`/pos/hub/replay`, `offline: true` ve onaysız `SET_WAITER` kabul eder; ötekiler 422 `HUB_ONLINE_ONLY`. İkinci kasa işlemi yalnız `setWaiter: true` yayınlayan ana kasaya gönderir; yayınlamayanda düğme kapalıdır. Yayındaki `ownerMembershipId` ve `waiterName` yeni garsonu gösterir; ikinci kasa bunu internet varken açılmış adisyonda ve masa planında da kullanır (yayın elindeki sürümden eskiyse kullanmaz). Yeni garson masasını ikinci kasada açabilir.

"Masadaki adisyona ekle" seçilince kuyruktaki garson ve masa değişikliği düşer: kendi adisyonu için yapılmıştı, masadakinin garsonu ve masası değişmez.

## Kapsam dışı

Bölme, birleştirme, toplu devir ve kasa kapama. Kodda denendi: `test/pos-kesintide-garson.e2e-spec.ts`, `PosOfflineWaiter.test.tsx`, `offline/waiter.test.ts`, `offline/sync.test.ts`, `offline/hub/link.test.ts`. Gerçek iki kasa ve gerçek kesinti denenmedi.
