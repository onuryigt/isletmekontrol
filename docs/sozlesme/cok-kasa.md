# Aynı şubede birden çok kasa: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni kasa eklenmedikçe hiçbir ekranda ve hesapta değişiklik olmaz. Göç: `20270301280800_cok_kasa`.

## Kurallar

- Her şubenin bir **Ana kasa**sı vardır. Yönetici yeni kasa ekler; şubede en çok 20 kasa olur.
- Her cihaz tek kasaya bağlıdır. Seçim yapılmadıysa Ana kasaya bağlıdır. Birden çok cihaz aynı kasayı kullanabilir.
- Para, onu alan cihazın kasasına yazılır; adisyonu başka cihaz açmış olabilir. Panelden ya da cihazsız alınan ödeme Ana kasaya yazılır.
- Nakit almak için **cihazın kendi kasası** açık olmalıdır. Bir kasa kapanınca ötekiler satışı sürdürür.
- Kasayı kapatmak yalnız o kasayı sayar. Gün sonu için bütün kasaların sayılmış olması gerekir; gün toplamı kasaların toplamıdır. Z cihaz başına bir kez alınır, kasa başına alınmaz.
- Bir kasa dünden açık kaldıysa öteki kasalar bugün açılabilir. Dünkü kasa kendi gününe sayılır, dünün gün sonu ayrıca alınır.
- Kaldırılan kasanın eski sayımları adıyla kalır; cihazları ve sayılmamış parası Ana kasaya geçer.

## Kasaları yönetmek (panel)

| Uç | Yetki | Gövde |
| --- | --- | --- |
| `GET /pos-admin/drawers/:branchId/tills` | `POS_REPORTS_VIEW` | |
| `POST /pos-admin/drawers/:branchId/tills` | `POS_MANAGE` | `{ "name": "Bahçe kasası" }` |
| `PATCH /pos-admin/drawers/:branchId/tills/:id` | `POS_MANAGE` | `{ "name"?, "sortOrder"? }` |
| `DELETE /pos-admin/drawers/:branchId/tills/:id` | `POS_MANAGE` | |
| `PATCH /pos/terminals/:id` | bugünkü gibi | `{ "drawerId": "…" }`, Ana kasa için `null` |

Liste: `{ "limit": 20, "tills": [{ "id", "name", "main", "sortOrder", "open", "terminals": [{ "id", "name" }] }] }`.

| Kod | Durum |
| --- | --- |
| 409 `TILL_NAME_TAKEN` | Bu adda kasa var (büyük küçük harf ayrılmaz) |
| 409 `TILL_LIMIT` | 20 kasa sınırı |
| 409 `TILL_OPEN` | Kasa açıkken kaldırılamaz; açık kasada para almış ya da gönderilmemiş ödemesi olan cihaz taşınamaz |
| 409 `MAIN_TILL` | Ana kasa kaldırılamaz |
| 404 `TILL_NOT_FOUND`, 400 `POS_TILL_INVALID` | Kasa bu şubede yok |

Henüz para almamış cihaz gün içinde de başka kasaya bağlanabilir.

## Satış ekranı

- `GET /pos/drawers/status`: çok kasada `drawerId`, `drawerName` gelir. `open` bu cihazın kasasını anlatır.
- `GET /pos/day-end`: `multi` (birden çok kasa var), `drawer: { id, name, main }`, `tills: [{ id, name, main, countedToday, session: { id, cashier, openedAt, businessDate, overdue } | null }]`. `tillControl`, `expenses` ve `suggested` yalnız seçili kasayı anlatır; `control` bütün şubeyi. Çok kasada `tillControl.offline` o kasanın çevrimdışı ödemelerini (`payments`), eşlenecek kartlarını (`unmatched`) ve farklarını (`diffs`; farkı kaydeden cihazın kasası) da taşır, kapanış ekranı bunları gösterir. Bir kasa açıkken `finishBlock: "TILLS_OPEN"`.
- `?drawerId=…` ile başka kasa açılır; yalnız `POS_MANAGE`, değilse 403 `TILL_OTHER`. Açma, hareket, ara sayım ve kapatmada da kural aynıdır.
- `POST /pos/drawers/:id/close`: `endDay: false` yalnız kasayı sayar. Başka kasa açıkken gün sonu istenirse 409 `TILLS_OPEN`, `tills: [{ drawerId, name, cashier }]`. Ekran bu durumda "Yalnız bu kasayı kapat" seçeneğini öne çıkarmalıdır.
- Gün sonunda sayılmamış para kalan kasa: 409 `UNCOUNTED_PAYMENTS`, `tills: [{ drawerId, name, count, amount }]`.
- Gün sonu yanıtında `tills[].name` ve `tills[].share` kasa kasa gelir; paylar ve kasasız ödemeler günün toplamını verir.

### Kasalar arası aktarım

`POST /pos/drawers/:id/movements` `{ "kind": "TRANSFER", "toDrawerId": "…", "toSessionId": "…", "amount": 20000, "reason": "Bozuk para" }`

Kaynakta çıkış, hedefte giriş aynı anda yazılır; ikisi aynı `reference` değerini ve `detail.transfer: { from, to }` bilgisini taşır. Şubenin toplamı değişmez. 400 `TRANSFER_SAME_TILL`, 409 `TRANSFER_TARGET_CLOSED` (hedef aynı iş gününde açık değil).

`toSessionId` isteğe bağlıdır: ekranda görülen hedef kasanın açık oturumu (`GET /pos/day-end` içindeki `tills[].session.id`). Hedef bu arada kapanıp yeniden açıldıysa 409 `TRANSFER_TARGET_CHANGED` döner ve hiçbir şey yazılmaz. Daha önce yazılmış istek aynı `clientRequestId` ile yinelenirse hedef değişmiş olsa da `{ "ok": true, "duplicate": true }` döner.

Hareket listesinde (`timeline`, yalnız rapor yetkisi olana) aktarımın iki satırı da `transfer: { from: { drawerId, name }, to: { drawerId, name } }` taşır; adlar aktarım anındakidir. Başka satırlarda alan yoktur.

`GET /pos/day-end` açık kasada `expectedCash` taşır: çekmecede şu anda olması gereken para (kuryedeki nakit hariç). Yalnız `POS_REPORTS_VIEW` olana gelir; nakit sınırı tanımlı olması gerekmez. Ekran, kasadakinden fazla para çıkarılırken ya da aktarılırken yalnız bu alan varsa uyarır; yetkisi olmayana hiçbir ipucu verilmez. Sunucu işlemi engellemez.

Yanıtı kaybolan aktarım `GET /pos/drawers/requests/:clientRequestId` ile sorulur; yanıtta `sessionId` kaynağı, `transfer: { drawerId, name, sessionId }` paranın yazıldığı hedefi söyler.

### Kurye nakdi

Teslimatı başka kasanın cihazı yazmış olabilir. Kurye vardiyası kapatılınca nakit, **vardiyayı kapatan cihazın kasasına** geçer. Yanıtta `receivedBy: { drawerId, name, cash }`; ekran "Para Paket kasasına alındı" demelidir. O kasa kapalıysa 409 `TRANSFER_TARGET_CLOSED`. Kasa geçmişinde yeni tür `COURIER`; ayrıntısı paranın hangi kasalardan geldiğini söyler.

## Panel ve patron uygulaması

- `GET /pos-admin/drawers`: şube başına `tills` (ad, açık mı, kasiyer, açılış, geçmiş gün mü).
- `GET /pos-admin/drawers/:branchId`: `sessions[].drawerName`.
- `GET /pos-admin/mobile/notices`: çok kasada `sessions[].drawerName`.
- Panelden girilen "kasadan" gider çok kasalı şubede hiçbir kasadan düşmez, gün toplamından düşer; gün sonu yanıtında `unassignedExpenses`.
- Nakit sınırı işletmede ya da şubede, açık kalma süresi Ana kasada seçilir; ikisi de her kasada ayrı ölçülür.

## Yapılmayanlar

X raporunda tek açılış süzgeci, panelde dönem için kasa toplamları, kurye vardiyası kapanırken başka kasa seçme ve kasa başına ayrı süre sınırı.

## Aynı anda süren yetki denetimi

Kasa açılırken yirmi kadar okuma isteği birlikte gelir. Aynı cihaz ve aynı oturumun o anda **süren** terminal, oturum ve yetki denetimi bu istekler arasında paylaşılır (`PosAuthService.staff`).

- Yalnız `GET` isteklerinde. Satış, ödeme ve öteki yazma istekleri her zaman kendi denetimini yapar.
- Denetim bitince silinir; hiçbir sonuç saklanmaz, sonraki istek baştan denetlenir.
- Denetim başladıktan sonra hesaba bir şey yazıldıysa (oturum kapatma, PIN, yetki, terminal) yeni istek ona katılmaz (`db/write-mark.ts`). İz süreç içidir: başka bir süreçteki yazma, o anda süren tek denetimin ömrü kadar (en çok bir istek süresi) geç görülebilir.
- Tanılama hesabı ve şube bilgisi her isteğin kendi bağlamına ayrıca yazılır.

Yerel ölçüm (25 tur, ortanca): 17 istek 725 ms yerine 275 ms, 51 istek 2.131 ms yerine 678 ms. Aynı oturumla ölçüldü; ayrı kasalar birbirinin denetimini paylaşmaz.
