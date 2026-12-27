# Garsonun yalnız kendi adisyonları

Taslak sözleşme. "Denetim düzeltmeleri" bölümü altındaki metne göre önceliklidir.

Add one positive permission, POS_TICKETS_ALL ("see every check on the sales screen"). A person who has it gets exactly today's behaviour. A person with POS_SELL but without it works in own-checks mode: the server returns only their own checks, checks shared with them, and open checks nobody owns. Occupied tables of other staff are shown as "Dolu · Ayşe K." with no number, customer or amount. Branch totals are hidden unless the person has the existing POS_REPORTS_VIEW. There is no second "hide revenue" permission, because anyone who sees all checks can add them up.

One helper file on the server makes the decision. It is applied at every public entry point: floor, lists, single check, commands, edit lock, history, payments, printing, kitchen summary, customer display push, fiscal document states, packages, cash drawer, panel write endpoints and the live event stream. Internal loading and row level security stay as they are, because ticket numbering, table occupancy checks and payment replay need all rows.

Shared tables use one new JSON column on pos_tickets. No new table is needed. A migration gives the permission to every role and personal exception that can sell or write checks today, so nothing changes until an owner switches it off.

Compared with the two products: Simpra has own-checks and separate closed-check permissions; the Kardo rows show menu and action permissions but no own-checks rule. This design adds occupied-table visibility without leaking amounts, table sharing, safe handover, per-person offline copies, and protection for cash collected offline.

This is a design from reading the code only. No build or test was run.

## Denetim düzeltmeleri

- **high:** Putting the visibility check in the public command/unlock/get functions will refuse the system's own actors. Customer-app payments run with a synthetic access that has only POS_TAKE_PAYMENT. A 403 there marks a payment the customer has already made as FAILED. Also, these actors have a null membershipId, so comparing it with a check that has no waiter would count as 'mine'. **Yapılacak:** Add an explicit system-actor flag that only server code can set (app, QR guest, kiosk) and skip the check for it. ticketVisible must require a non-null membershipId. Test an app payment on a check owned by a waiter.
- **high:** Other people's checks leak through the X report. Someone with POS_REPORTS_VIEW but without POS_TICKETS_ALL still receives the name, total and unpaid amount of every open check, and payments with ticket numbers. The endpoint is not in the design's list, although its own rule says single checks stay private. **Yapılacak:** Filter the open, payments and operations detail to the person's own checks and keep the totals. Apply the same rule to the day-end screen and to the X print. Add the endpoint to the permission test.
- **medium:** A repeated request can still return a check the person may no longer see. When a refund or payment void is pending or failed, the retry branch returns an error containing the full ticket, before the normal load and checks. **Yapılacak:** Run the visibility check before any response that carries a ticket. If access is lost, return the result of the operation without the ticket. Test a retry after the check was handed over.
- **medium:** The design's list of paths is incomplete. Handing over a waiter is a separate command, and staff points and mobile gifts also call the ticket service. **Yapılacak:** Treat both waiter commands the same: the old owner gets 'access lost' and the live event reaches both people. Add the other callers to the list and state for each whether it is a person or a system actor.

## Kurallar

- Yeni yetkinin adı: "Satış ekranında bütün adisyonları gör (kapalıysa kişi yalnız kendi adisyonlarını görür)". Yetki açıksa her şey bugünkü gibidir.
- Güncelleme günü kimsenin ekranı değişmez. Bugün satış yapabilen ya da adisyon düzeltebilen her role ve kişiye özel izne bu yetki kendiliğinden verilir. İşletme isterse rolden kaldırır.
- Kendi adisyonum: garsonu ben olan adisyondur. Adisyonu açan kişi garson olur. Adisyon devredilince yeni garsonun olur, eski garson artık göremez.
- Garsonu olmayan açık adisyonu (örneğin QR siparişi) satış yapan herkes görür ve üstlenebilir. Böylece hiçbir masa sahipsiz kalmaz. Aynı anda iki kişi üstlenirse ilk gelen alır.
- Kapanmış ve garsonu olmayan adisyonu, sınırlı kişi yalnız kendisi açtıysa görür.
- Masa planında başkasının masası gizlenmez, "Dolu" görünür ve garsonun adı yazar. Adisyon numarası, müşteri adı, ürünler ve tutar görünmez.
- Başkasının masasına dokununca adisyon açılmaz. Ekran, masanın kimde olduğunu söyler. Masada birden çok adisyona izin verilmişse kişi kendi yeni adisyonunu açabilir.
- Toplam ciro, açık toplam, bölge toplamı ve geçmişin alt toplamı sınırlı kişiye gösterilmez. Kişide "Satış ekranı ve kasa raporlarını gör" yetkisi de varsa toplamlar görünür. Tek tek adisyonlar yine yalnız kendisininkilerdir.
- Geçmişte ve aramada yalnız kendi adisyonları çıkar. Başkasının numarasını yazınca sonuç gelmez. Personel süzgeci sınırlı kişide görünmez ve sınırı aşamaz.
- Başkasının adisyonu devralınamaz. "Düzenlemeyi devral" yetkisi yalnız kişinin zaten görebildiği adisyonda çalışır.
- Sınırlı kişi başkasının adisyonunu kendi üstüne yazamaz. Masayı garsonu ya da atama yetkisi olan biri devreder. Atama için bugünkü yetki geçerlidir.
- Taşıma ve birleştirmede iki adisyon da kişinin görebildiği adisyon olmalıdır. Birleştirmede hedef adisyonun garsonu değişmez.
- Ortak masa: adisyonun garsonu ya da atama yetkisi olan kişi en çok 5 yardımcı ekler. Yardımcı adisyonu görür ve kendi yetkileriyle çalışır. Yardımcı, masayı devredemez ve başka yardımcı ekleyemez.
- Yardımcı olarak yalnız o şubede satış yapabilen kişi seçilir. Yardımcı garson olursa listeden çıkar. Devirde öteki yardımcılar kalır.
- Müdürün yerinde ya da telefondan verdiği onay, garsona başkasının adisyonunu açmaz. Onaylayan müdürün gördükleri değişmez.
- Bekleyen ödemeler, yazar kasa işlemleri, hesap fişi ve mutfak fişi yalnız görülebilen adisyon için listelenir ve çalışır.
- Mutfak ekranı ve müşteri ekranı cihazları değişmez. Garson yalnız görebildiği adisyonu müşteri ekranına gönderebilir.
- Garson çağrısı herkese gider, çünkü müşteri beklemez. Çağrıda masa adı vardır, tutar yoktur.
- QR isteğini satış yapan herkes onaylayabilir. Onay, başkasının adisyonunu göstermez.
- Sınırlı kişi yalnız kendi aldığı ya da kurye olarak taşıdığı paketleri görür. Gelen paketleri yöneten kişide bu yetki açık kalmalıdır.
- Kasa ekranında sınırlı kişi yalnız kendi açık adisyonlarını görür. Devir tutarı, giderler ve şube toplamları gizlenir. Gün sonu almak için bütün adisyonları görme ya da kasa raporu yetkisi gerekir.
- İnternet yokken de aynı sınır geçerlidir. Sınırlı kişi cihazda başkasının son görülen adisyonlarını açamaz.
- Toplanan para kaybolmaz. Garson bir adisyonda çalışmış ve internet yokken nakit almışsa, adisyon bu arada devredilse bile ödeme bağlantı gelince işlenir.
- Panelden de aynı sınır geçerlidir. Panelde adisyon düzeltmek için bütün adisyonları görme yetkisi, satışları görme yetkisi ya da adisyonun kendisinin olması gerekir.
- Yetki değişince yeni kural sonraki işlemde uygulanır. Açık ekran en geç 5 dakika içinde kendini yeniler.

## Uçlar

### Common rule for every endpoint below

- **İstek:** Unchanged headers: Authorization: Bearer ipt_... and X-Pos-Session: pss_...
- **Yanıt:** Own-checks mode means: the person has POS_SELL but not POS_TICKETS_ALL for the branch. In this mode a check is visible when one of these is true: waiterMembershipId is me; I am in helpers; it is OPEN, has no waiter and is not a package check; it has no waiter and I opened it; it is a package on my own open courier shift.
- **Hatalar:** 403 {"statusCode":403,"code":"POS_TICKET_NOT_YOURS","message":"Bu adisyon başka bir personelde. Görmek için masanın garsonundan ya da yetkili birinden devir isteyin."}. The body never contains ticket, number, amount, customer or staff name. A check of another branch or an unknown id stays 404 as today. This check runs before the closed, version and lock checks, because those errors carry the full ticket.
- **Yetki:** POS_TICKETS_ALL, scopes ACCOUNT, BUSINESS, BRANCH, group "Satış ekranı", module POS. Label: "Satış ekranında bütün adisyonları gör (kapalıysa kişi yalnız kendi adisyonlarını görür)"
- **Uyumluluk:** With POS_TICKETS_ALL, existing response fields keep today's values and none is removed. The only additions are optional fields. The migration gives the permission to everyone who can sell today.

### GET /permissions, GET/POST/PATCH /roles, personal exceptions

- **İstek:** New key usable in permissions: {"permission":"POS_TICKETS_ALL","scope":"BRANCH"}
- **Yanıt:** Catalog has one more entry: {"key":"POS_TICKETS_ALL","label":"Satış ekranında bütün adisyonları gör (kapalıysa kişi yalnız kendi adisyonlarını görür)","group":"Satış ekranı","scopes":["ACCOUNT","BUSINESS","BRANCH"]}
- **Hatalar:** Existing errors. A person cannot give a permission or scope they do not hold.
- **Yetki:** ROLE_VIEW / ROLE_MANAGE as today
- **Uyumluluk:** No shape change. A role created without this key is in own-checks mode, so the role screen must tick it together with POS_SELL by default.

### GET /pos/terminal/settings

- **İstek:** Unchanged
- **Yanıt:** Two new booleans in can: {"can":{"assistant":false,"takeover":false,"stockOut":true,"assignWaiter":false,"manage":false,"allTickets":false,"totals":false}}. totals = POS_TICKETS_ALL or POS_REPORTS_VIEW.
- **Hatalar:** Unchanged
- **Yetki:** POS_SELL
- **Uyumluluk:** If allTickets or totals is missing (old server), the screen treats it as true.

### GET /pos/floor

- **İstek:** Unchanged
- **Yanıt:** Existing shape plus top-level scope "ALL" | "OWN". In OWN: tables[].tickets and quickTickets hold only visible checks. Each table has others: {"count":1,"waiterNames":["Ayşe K."]}. Example table: {"id":"<uuid>","name":"M4","state":"OPEN","minutesOpen":35,"tickets":[],"others":{"count":1,"waiterNames":["Ayşe K."]}}. state and minutesOpen are calculated from all checks of the table. Each visible check also has helpers: [{"membershipId":"<uuid>","name":"Mehmet Y."}] after slice 4.
- **Hatalar:** Unchanged
- **Yetki:** POS_SELL
- **Uyumluluk:** In ALL, scope is "ALL" and others is absent. The existing "tickets" field keeps its shape. When others.count > 0 the screen must use the server's state and not recalculate it from tickets.

### GET /pos/tickets?view=OPEN|RECENT and GET /pos/tickets/:id

- **İstek:** Unchanged
- **Yanıt:** List: same array, only visible checks. The filter runs in the database before the 100/30 limit. Single check: same full ticket.
- **Hatalar:** GET by id: 403 POS_TICKET_NOT_YOURS
- **Yetki:** POS_SELL
- **Uyumluluk:** Shape unchanged

### POST /pos/tickets (open a check)

- **İstek:** Unchanged
- **Yanıt:** Success unchanged. The opener is the waiter.
- **Hatalar:** 409 TABLE_OCCUPIED for own-checks staff when the table has only other people's checks: {"statusCode":409,"code":"TABLE_OCCUPIED","message":"M4 masası dolu (Ayşe K.).","tickets":[],"others":{"count":1,"waiterNames":["Ayşe K."]}}. If one of the checks is visible, tickets contains only the visible ones, as today: [{"id":"<uuid>","number":128}].
- **Yetki:** POS_SELL
- **Uyumluluk:** With POS_TICKETS_ALL the message and tickets are as today. The client must accept an empty tickets array and hide "add to the table's check".

### POST /pos/tickets/:id/commands

- **İstek:** Unchanged for existing commands. Example claim of an unowned check: {"clientOpId":"<uuid>","version":3,"type":"SET_WAITER","membershipId":"<my id>"}
- **Yanıt:** Existing response plus optional access. If the command itself takes the check away from the person (hand-over): 200 {"ticket":{...},"duplicate":false,"access":"LOST"}. A repeated clientOpId by the same person after access is lost: 200 {"ticket":null,"duplicate":true,"access":"LOST"}.
- **Hatalar:** 403 POS_TICKET_NOT_YOURS for the check itself, for targetTicketId, and for the other check in UNDO_MERGE / UNDO_MOVE. For MOVE_TABLE, MOVE_LINES and UNDO_MOVE, tickets in 409 TABLE_OCCUPIED and POS_TARGET_AMBIGUOUS lists only visible checks and others is added. The message has no number when the check is not visible. If MOVE_LINES targets a table whose only check is not visible: 409 TABLE_OCCUPIED with tickets [] and others. Existing codes unchanged: 403 POS_ASSIGN_NOT_ALLOWED, 409 TICKET_VERSION, 409 TICKET_CLOSED.
- **Yetki:** POS_SELL plus today's permission of each command. SET_WAITER to another person still needs POS_ASSIGN_WAITER.
- **Uyumluluk:** access is absent when nothing was lost. ticket can be null only together with access "LOST", so the new screen must be live before a role can lose the permission.

### POST /pos/tickets/:id/commands with type SET_HELPERS (shared table, slice 4)

- **İstek:** {"clientOpId":"<uuid>","version":7,"type":"SET_HELPERS","helperIds":["<uuid>","<uuid>"]}. The list replaces the old one. 0 to 5 different ids. [] ends sharing.
- **Yanıt:** {"ticket":{...,"waiterMembershipId":"<uuid>","helpers":[{"membershipId":"<uuid>","name":"Mehmet Y."}]},"duplicate":false}
- **Hatalar:** 403 POS_HELPERS_NOT_ALLOWED {"message":"Yardımcıyı yalnız masanın garsonu ya da atama yetkisi olan biri değiştirebilir."}; 400 POS_WAITER_INVALID (existing, person cannot sell in this branch); 400 POS_COMMAND_INVALID (more than 5, repeated id, or the waiter's own id); 409 TICKET_CLOSED; 409 TICKET_VERSION.
- **Yetki:** POS_SELL and being the waiter of the check, or POS_ASSIGN_WAITER with a visible check
- **Uyumluluk:** New command. Existing tickets have helpers []. Works for everyone, also when nobody is in own-checks mode.

### POST /pos/tickets/:id/lock and /unlock

- **İstek:** Unchanged: lock body {"takeover":true}
- **Yanıt:** lock: unchanged. unlock always releases the person's own lock. If the check is no longer visible: {"ticket":null,"released":true,"discarded":false,"access":"LOST"}.
- **Hatalar:** lock: 403 POS_TICKET_NOT_YOURS before any lock information is returned, even with POS_TABLE_TAKEOVER. unlock on a check that is not visible and not locked by me: 403 POS_TICKET_NOT_YOURS. Existing: 409 TICKET_LOCKED, 403 POS_TAKEOVER_NOT_ALLOWED, 423 TICKET_FISCAL_LOCKED.
- **Yetki:** POS_SELL; takeover needs POS_TABLE_TAKEOVER
- **Uyumluluk:** Unchanged for POS_TICKETS_ALL

### GET /pos/receipts and GET /pos/receipts/:id (history)

- **İstek:** Unchanged. staff is combined with the own filter and cannot widen it.
- **Yanıt:** List contains only visible checks; total and pages count only them. Without can.totals: {"summary":{"paidCount":12,"total":null,"paidTotal":null,"refundedTotal":null,"netTotal":null,"hidden":true}}. With POS_REPORTS_VIEW but not POS_TICKETS_ALL: rows are own checks; summary is the total of the whole filter for the branch plus "scope":"BRANCH", and paidCount is also the branch count.
- **Hatalar:** GET by id: 403 POS_TICKET_NOT_YOURS
- **Yetki:** POS_SELL
- **Uyumluluk:** With POS_TICKETS_ALL unchanged and hidden is absent. The new screen must handle null amounts before the server sends them.

### GET /pos/payments/pending; POST /pos/tickets/:id/payments/:paymentId/check and /cancel

- **İstek:** Unchanged
- **Yanıt:** Pending list: only visible checks, both payments and refunds. check and cancel: unchanged.
- **Hatalar:** check / cancel: 403 POS_TICKET_NOT_YOURS, except when I took the payment (takenByMembershipId is me). In that case the action runs, and if the check is no longer visible the answer has ticket null and access "LOST".
- **Yetki:** Today's permissions
- **Uyumluluk:** The exception keeps a pending card payment from getting stuck after a hand-over.

### GET /pos/stream (SSE)

- **İstek:** Unchanged
- **Yanıt:** Own-checks staff receive event ticket only when the check belongs to them, is shared with them, has no waiter, or has just left them. For other checks they receive event floor: {"type":"floor","seq":812,"at":"2026-12-21T10:00:00.000Z"} without ticketId, tableId or version. floor, menu and settings go to all. approval and takeover stay limited to the terminal. When the person's access changes, the server sends event settings within 5 minutes.
- **Hatalar:** Unchanged
- **Yetki:** POS_SELL
- **Uyumluluk:** No new event type. No owner information is sent in the events. When a ticket event leads to 403 POS_TICKET_NOT_YOURS on re-read, the screen closes the check.

### POST /pos/replay and GET /pos/ops/:clientOpId (offline queue)

- **İstek:** Unchanged
- **Yanıt:** Unchanged for visible checks. If the check is no longer visible but the same person has an event on it in the last 24 hours, the queued command is still applied and the result includes ticket and "access":"LOST". A query for an operation done by someone else on a check that is not visible has ticket null.
- **Hatalar:** Per operation: 403 POS_TICKET_NOT_YOURS if the person never worked on the check in the last 24 hours. A refused relayed cash payment is written as a cash difference, as today.
- **Yetki:** As today
- **Uyumluluk:** ticket is kept in replay answers on purpose, because the queue needs the current version to continue. The online /commands endpoint has no such exception.

### Printing: POST reprint bill / kitchen slip, job retry and reroute, drawer opening for a payment

- **İstek:** Unchanged
- **Yanıt:** Unchanged
- **Hatalar:** 403 POS_TICKET_NOT_YOURS when the job or request belongs to a check that is not visible. Jobs without ticketId (reports, tests) are unchanged.
- **Yetki:** POS_REPRINT and today's permissions
- **Uyumluluk:** Unchanged for POS_TICKETS_ALL

### Kitchen: ticket kitchen summary; GET terminal-events/stream

- **İstek:** Unchanged
- **Yanıt:** Stream: kitchen, course_ready and print_failed are sent only for visible checks. waiter_call goes to everyone; if the check is not visible, call.ticketId is null and tableName stays.
- **Hatalar:** Kitchen summary of a check: 403 POS_TICKET_NOT_YOURS
- **Yetki:** POS_SELL
- **Uyumluluk:** Kitchen display (KDS) and number board devices are not changed.

### Customer display: POST /customer-display/push and GET /customer-display/local

- **İstek:** Unchanged
- **Yanıt:** push: unchanged. local: when the last pushed check is not visible to the signed-in person, the idle view (mode IDLE) is returned.
- **Hatalar:** push with ticketId: 403 POS_TICKET_NOT_YOURS
- **Yetki:** As today
- **Uyumluluk:** The customer-facing device endpoints (/state and /stream) are not changed.

### Fiscal device: heartbeat, GET /pos/terminal/fiscal/:id, document/:id, action/:id

- **İstek:** Unchanged
- **Yanıt:** heartbeat.states contains only visible checks and checks this terminal is processing now.
- **Hatalar:** By id: 403 POS_TICKET_NOT_YOURS, except for a check this terminal is processing now, so a running device job can finish.
- **Yetki:** As today
- **Uyumluluk:** Unchanged for POS_TICKETS_ALL

### GET /pos/terminal/delivery, /inbox and package actions

- **İstek:** Unchanged
- **Yanıt:** Board: own-checks staff always get packages of their own open courier shift or packages they opened, also without mine=1. counts and couriers are calculated from the same rows. inbox: calls and QR requests unchanged; package order ids only if visible.
- **Hatalar:** Action on a package that is not visible: 403 POS_TICKET_NOT_YOURS
- **Yetki:** As today
- **Uyumluluk:** Unchanged for POS_TICKETS_ALL

### Cash drawer: state and close (day end)

- **İstek:** Unchanged
- **Yanıt:** state without can.totals keeps every field but adds "limited":true. control.open has only visible checks; control.offline has empty lists and zero amounts; suggested is null; session.opening is null; expenses is []; timeline is [].
- **Hatalar:** close without can.totals: 403 {"code":"POS_TOTALS_NOT_ALLOWED","message":"Gün sonunu almak için kasa raporlarını görme yetkisi gerekir."}
- **Yetki:** POS_TAKE_PAYMENT; close also needs POS_TICKETS_ALL or POS_REPORTS_VIEW
- **Uyumluluk:** The status endpoint, which returns only open, is unchanged. Everyone who can close the day today keeps it through the migration.

### /pos-admin/tickets/:id write endpoints (panel)

- **İstek:** Unchanged
- **Yanıt:** Unchanged
- **Hatalar:** 403 POS_TICKET_NOT_YOURS if the person has neither POS_TICKETS_ALL nor SALES_VIEW for the branch and the check is not their own
- **Yetki:** Today's action permission plus POS_TICKETS_ALL or SALES_VIEW, or own check
- **Uyumluluk:** The migration also covers roles with panel action permissions and no POS_SELL, so today's users keep access.

### Other endpoints that take a ticketId: mobile-gift, staff points eligible/purchase, loyalty quote, corporate meal usage, remote approval request

- **İstek:** Unchanged
- **Yanıt:** Unchanged
- **Hatalar:** 403 POS_TICKET_NOT_YOURS for the requester. The approver's endpoints are unchanged.
- **Yetki:** As today
- **Uyumluluk:** Unchanged for POS_TICKETS_ALL

## Adımlar

- 1. Tolerant screen: accepts all new optional fields, null amounts, ticket null and the new 403 code, and keeps separate device copies per person. No visible change. Can be released alone.
- 2. Server rule and permission together: migration, POS_TICKETS_ALL, ticket-scope.ts, all endpoints in the contract, stream filter, offline exception, panel guard and the leak test. Everyone keeps today's behaviour because everyone receives the permission. Do not release the permission before all endpoints are covered.
- 3. Role and sales screens: explanation and automatic tick in the role editor, new waiter preset, occupied-table card, claim button, hidden totals, history and cash screen texts. From here owners can limit a role.
- 4. Shared tables: helpers column, SET_HELPERS, helper selection and "Ortak masa" label.
- 5. Local main till: owner id in the shared check data, so limited staff also see the correct names and their own checks during an internet outage.
- 6. Optional, only if customers ask: a separate permission POS_HISTORY_VIEW for closed and cancelled checks, with the same kind of migration. It would cover GET /pos/receipts and GET /pos/tickets?view=RECENT. A "checks of the open cash session only" filter is not planned, because own checks and the history permission cover the need with less complexity.

## Sunucu işleri

- Add POS_TICKETS_ALL after POS_SELL in apps/api/src/access/permissions.ts, to the POS list in apps/api/src/modules/modules.ts:145, and to every template in role-templates.ts that has POS_SELL, with the same scope (lines 61, 94, 116, 163).
- Create apps/api/src/pos/ticket-scope.ts. Pure functions: seesAll(ctx), seesTotals(ctx), ticketVisible(ctx, t), visibleWhere(ctx): Prisma.PosTicketWhereInput ({} when seesAll), assertVisible(ctx, t), othersOf(tickets). ticketVisible and visibleWhere must express the same rule; a unit test compares them case by case.
- Keep PosTicketsService.load raw. Internal callers (packages, QR approval, table numbering, occupancy checks) need all rows. Put assertVisible in the public methods: get, lock, unlock, checkPayment, cancelPayment, byOp and the duplicate branch of open. Add visibleWhere to list and pendingPayments.
- In apply(), after the row locks and load: first look up the repeated clientOpId. If the same person did it, return success, with ticket null and access LOST when the check is not visible. If another person did it and the check is not visible, throw 403. For a new command call assertVisible before the closed, version and lock checks, because those errors contain the ticket.
- Check the second check too: loadTarget in ticket-ops.ts:717, the source in undoMerge, and the other check in undoMoveLines. Build the 409 lists in ticket-ops.ts:704-706, 781-785, 952-957 and about 995 and in open() through one helper that returns visible tickets plus others and chooses the message without a number.
- In moveLines, when the only check of the target table is not visible, throw TABLE_OCCUPIED before loadTarget, so the ticket id is not revealed.
- SET_WAITER needs no new rule. The visibility check already stops taking a foreign check, and the row lock with the version check decides between two people who claim the same unowned check. Set access LOST when the result is no longer visible to the person.
- command(): before verifying the approver's PIN, check visibility, so approval attempts cannot be spent or used on a check that is not visible.
- Pass an internal option {workedBefore: true} only from PosOfflineService to open/command. It allows a check with an event by the same membershipId in the last 24 hours. Never set it from the online controller. viewIn stays raw for replay results; opStatus uses the visibility rule.
- Floor: load all open checks as today, calculate state and minutesOpen from all of them, then split into visible tickets and others. Do not filter in the query, or occupied tables would look empty.
- Receipts: add visibleWhere as an AND beside the staff filter. Do not merge it into the same OR key, because the staff filter already uses OR. Calculate the sums query only when seesTotals is true.
- Events: add an internal audience?: string[] | null to the published body. null means the check has no waiter. The list holds the waiter and helpers before and after the change. The stream sends ticket only for seesAll, null, or a list with my id; a missing audience becomes a floor event. Remove audience before writing to any stream. Carry it through NOTIFY; it stays far below the 7900 byte limit. Fill it at the publish calls in tickets.service.ts (429, 487, 521, 700, 722, 748, 814, 947, 983, 1000, 1328).
- Stream recheck: replace ctx with the fresh result every 5 minutes, and send a settings event if allTickets or totals changed. Do the same in the kitchen terminal stream with its existing 1 minute recheck.
- Add the check to: print-terminal.service.ts ticket() plus job retry and reroute (job.ticketId) and drawer opening for a payment; kds.service.ts:387; customer-display push and local; fiscal heartbeat, detail, document and action; mobile-pos redeemAtPos; staff-points eligible and createPurchase; accounts loyalty; corporate usage with ticketId; remote-approval request.
- Packages: in DeliveryTerminalController pass a forced own filter to board() when seesAll is false: the person's open courier shift or ticket.openedByMembershipId. Check visibility in the terminal act, edit and assign paths and filter order ids in inbox. QR decide() already returns only id and status, so it needs no change.
- Cash drawer: in state() limit the listed fields when seesTotals is false; add waiterMembershipId (and helpers) to the select in report.ts checks() for the filter. In close() require seesTotals before the lock is taken. checks() itself stays complete, so day-end blocking conditions do not change.
- Panel: in PanelTicketsService use one guard before each write: POS_TICKETS_ALL or SALES_VIEW for the branch, or own check. It must use the person's real access, not the elevated() wrapper.
- Shared table (slice 4): add the helpers JSON column, the SET_HELPERS command and event with old and new lists, helpers in ticketView and the floor. On SET_WAITER remove the new waiter from helpers. visibleWhere uses helpers: {array_contains: [{membershipId}]}, the JSON pattern already used for refunds in tickets.service.ts:1022.
- Write POS_TICKET_NOT_YOURS refusals to no audit table. They are normal after a hand-over. Role changes are already recorded.

## Ekran işleri

- First release a tolerant screen: accept scope, others, null summary amounts, ticket null with access "LOST", empty tickets in TABLE_OCCUPIED, and the new 403 code. Missing can.allTickets and can.totals mean true.
- Role screen (RolesPage.tsx): when "Satış ekranında satış yap" is ticked, also tick the new permission with the same scope. The user can untick it. Then show under it: "Bu roldeki kişiler yalnız kendi adisyonlarını görür. Başkasının masası dolu görünür, tutarı görünmez. Paketleri yöneten ve gün sonu alan kişide bu yetki açık kalmalı."
- If the role also has POS_REPORTS_VIEW, show: "Bu rolde kasa raporu yetkisi var; şube toplamları görünmeye devam eder."
- rolePresets.ts: add the new permission to Barista, Şef, Garson and Kasiyer. Add a preset "Garson (yalnız kendi adisyonları)" with POS_SELL, POS_MOVE_TABLE and POS_MOVE_LINES. Add the key to lib/permissions.ts, lib/modules.ts and roleInsights.ts ("Genel ve onay").
- Floor card: when others.count > 0 and tickets is empty, show the occupied colour from the server's state, the time, and "Dolu · Ayşe K.". With two or more names: "Dolu · Ayşe K. +1". If waiterNames is empty: "Dolu". No amount, number or customer. A mixed table shows the own check plus "+1 başka adisyon".
- Tapping such a table opens a small window: "Bu masa Ayşe K. üzerinde. Adisyonu görmek için devir isteyin." Button "Tamam". If multiTicket is on, also "Yeni adisyon aç". This works from the floor data and makes no request.
- lib/posFloor.ts: when others.count > 0, keep the server's state and minutesOpen instead of recalculating from tickets. Count such tables as occupied in filters and never as empty.
- Hide area total, "Açık toplam" and the total on the open-check panel when can.totals is false. With can.allTickets false, hide the "Masalarım" tab, because every list is already the person's own.
- Unowned check: badge "Garsonu yok" and button "Masayı üstlen", which sends SET_WAITER with the person's own id. On 403 POS_TICKET_NOT_YOURS show "Masayı başka bir personel üstlendi." and refresh the floor.
- History: hide the staff filter when can.allTickets is false. When summary.hidden is true show "12 adisyon" without an amount. With summary.scope "BRANCH" label the amount "Şube toplamı". Empty state: "Bu aralıkta size ait adisyon yok."
- Waiting checks and recent sales drawers: no layout change. Empty state: "Size ait bekleyen adisyon yok."
- Open check loses access (ticket event followed by 403, or access "LOST"): close it, drop it from memory and from the device copy, go to the floor and show "Adisyon başka personele devredildi." Unsent queue entries of that check stay in the queue.
- After an own hand-over show "Masa Ayşe K. adlı kişiye devredildi." The bulk hand-over (FloorHandover.tsx) already works on visible checks and needs no other change.
- Hide "Düzenlemeyi devral" for tables that are only in others. In the hand-over, move and merge windows list only visible checks. For an occupied table that is not visible show "Dolu · Ayşe K." as not selectable.
- Shared table: in the waiter window add "Yardımcılar", with a multi-select of people who can sell in this branch, at most 5, button "Kaydet". Show it to the check's waiter and to can.assignWaiter. On the card show "Ortak masa". Explanation: "Yardımcılar bu adisyonu görür ve kendi yetkileriyle çalışır."
- Device copies (offline/snapshots.ts): keep the shared floor and ticket keys only for people with allTickets true. For others use keys with their membershipId. A person in own-checks mode never reads the shared keys. Delete the person's copy of a check after 403 or access "LOST".
- Clear the in-memory known checks (rt.engine.knownTicket) when the signed-in person changes. The outbox is never cleared.
- Save allTickets and totals in the person's offline PIN record each time the settings load online. If an old record has no value, use true, which is today's behaviour. On an offline sign-in take can from this record.
- Main till copies: add optional waiterMembershipId and waiterName to HubTicket, filled from the OPEN entry (outbox entries already have membershipId and staffName) or the server copy. In own-checks mode withHubTickets adds other people's checks only to others. A check without an owner id from an old main till is shown only as "Dolu".
- Local network opening refused because the table is busy (hub/client.ts:223): in own-checks mode do not use tableTicketId.
- Queue conflicts (offline/rebase.ts): add POS_TICKET_NOT_YOURS to TRANSIENT_403, so a command offers "Yeniden dene" and a payment offers "Yeniden dene" or cash difference. Text: "Adisyon başka bir personelde. Devraldıktan sonra yeniden deneyin." For TABLE_OCCUPIED without a ticket id hide only "add to the table's check" and keep the other options.
- Cash screen with limited true: hide amounts, expenses, timeline and the day-end button. Text: "Kasa toplamları için rapor yetkisi gerekir."
- All new texts go through the existing translation functions with an English version.

## Testler

- Default: a migrated STAFF role gets the same floor, list, history and stream answers as before. Run the existing POS tests unchanged with template roles.
- Migration: role with POS_SELL at each scope; role with only POS_VOID; role with two source permissions of different scope gets the widest; personal GRANT with an end date is copied; REVOKE is not; second run adds nothing; row level security is forced again on both tables.
- Unit: a table of cases (waiter me, helper, no waiter open, no waiter closed, opened by me and handed over, package with and without my shift) gives the same result from ticketVisible and from the database filter.
- New e2e file pos-own-tickets with waiters A and B and a manager. A's floor shows B's table as occupied with the name. The whole JSON is searched for B's ticket id, number, customer and amount, and none is found.
- Loop over every public endpoint that takes a ticket id with A's session and B's check. Each must return 403 POS_TICKET_NOT_YOURS and a body without ticket. The list is kept in one array, so a new endpoint is added in one place.
- Error order: B's check when closed, locked, or sent with an old version still gives A only 403, never TICKET_CLOSED, TICKET_LOCKED or TICKET_VERSION with a ticket.
- Lock: takeover with POS_TABLE_TAKEOVER on B's check gives 403. unlock does not return B's check. After a hand-over during A's lock, A can still release it.
- Hand-over: A to B with POS_ASSIGN_WAITER returns access LOST, the next GET gives 403, and B sees the check. The same clientOpId sent again succeeds without a ticket and without a second event.
- Two waiters claim the same unowned check at the same time: exactly one succeeds and the other gets 403 or a version error without a foreign ticket.
- Move and merge: foreign target gives 403. TABLE_OCCUPIED and POS_TARGET_AMBIGUOUS list only visible checks. Undo of a merge with a foreign source gives 403. Totals of both checks stay the same after every refusal.
- History: A cannot find B's check by number or with staff=B. summary amounts are null without POS_REPORTS_VIEW and present with it. Page count matches A's rows.
- Offline cash: A opens a check, takes cash offline, a manager gives the check to B, then A's queue is sent. The payment is applied once and the check balance is correct. Sending it again adds nothing. The same command through the online endpoint gives 403.
- Offline payment on a check A never worked on: refused, and with a main till relay the cash becomes exactly one cash difference.
- Stream: A gets floor without ids for B's change, ticket for own, shared and unowned checks, and ticket when a check leaves A. An event without audience becomes floor. audience is never in the output, also after passing through NOTIFY.
- Stream after the role changes: a settings event arrives after the recheck and foreign ticket events stop.
- Payments: a pending card payment that A started can be checked by A after a hand-over; the pending list shows only visible checks.
- Panel: a person in own-checks mode with POS_TAKE_PAYMENT cannot write to B's check in the panel. With SALES_VIEW they can. A role with only POS_VOID works as before after the migration.
- Cash drawer: state has no branch amounts for a limited person, close gives 403 POS_TOTALS_NOT_ALLOWED and changes nothing, and a cashier with the permission closes as before.
- Approval: the manager's PIN and phone approval work on A's own check. A request for B's check is refused before the PIN is counted.
- Shared table: helper sees and adds a product; helper cannot change helpers or hand over; removed helper gets 403; new waiter leaves the helper list; a sixth helper and a person who cannot sell are refused; another account's membership id is refused.
- Tenant isolation: the same ids used from another account still give 404.
- Web: occupied card without amount, tapping it makes no request, totals hidden, history with null amounts, role screen ticks both permissions together, open check closes on lost access.
- Web offline: manager signs in online, waiter signs in offline on the same device. The manager's floor and checks are not shown; the waiter's own copy is. An old PIN record without the new field behaves as today. The queue survives a change of person.
- Update the 14 existing spec files that create custom roles with POS_SELL: add POS_TICKETS_ALL where the test expects branch-wide access.

## Riskler

- A missed endpoint would leak a check. Many services read pos_tickets directly. Keep the endpoint list in one test array and search for direct posTicket reads in review. I did not open every service that accepts a ticketId; staff points, loyalty quote and corporate usage were seen only in search results.
- Wrong place for the check: TICKET_VERSION, TICKET_CLOSED and TICKET_LOCKED carry the full ticket. If the visibility check comes after them, the amount leaks through the error.
- A role created from an old open browser tab or by another tool without the new permission starts in own-checks mode. The role screen explains it, but someone may be surprised once.
- If all people on duty are limited, nobody can accept platform packages or take the day end. The role screen warns about this. The server does not block the setting.
- Device copies are hidden by the screen, not encrypted. Someone with technical access to a shared device could still read copies saved for a manager. The server does not send new foreign checks to a limited person.
- The local main till shares checks between devices of the branch without a staff check. During an internet outage the limit there is applied by the screen only. An older main till sends no owner, so those tables show only as occupied.
- The replay exception lets a person see a check they worked on in the last 24 hours, by sending a queued operation. This is accepted so collected cash is not lost. The online endpoint has no such exception.
- Old cached screens may not understand null summary amounts or ticket null. The tolerant screen must therefore be live first, and terminals need a refresh before an owner limits a role.
- A limited device re-reads the floor after other people's changes. This is the same number of floor requests as today. The server does not send foreign ticket ids, so no extra single-check requests appear.
- When a manager moves products to an empty table, the new check belongs to the manager, as today. A limited waiter then sees that table as occupied until it is handed over.
- Waiter names on occupied tables are visible to other sellers, as they are today.

## Veri geçişi

Slice 2, for example 20270301183000_pos_kendi_adisyonu (use the next free number after 20270301182000_assistant_brief). No schema change. Follow 20270301136510_pos_izin_ayrintisi:
1) ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY. INSERT POS_TICKETS_ALL for each role that has POS_SELL, POS_TAKE_PAYMENT, POS_PAYMENT_EDIT, POS_PAYMENT_VOID, POS_VOID or POS_REOPEN. Use one row per role with the widest scope found (DISTINCT ON role_id, order ACCOUNT, BUSINESS, BRANCH). ON CONFLICT (role_id, permission) DO NOTHING. Then FORCE ROW LEVEL SECURITY again.
2) The same for member_permission_overrides, only effect = 'GRANT': widest scope, latest expires_at (no end date wins), same account_id, membership_id, note and creator. REVOKE rows are not copied, because a person who cannot sell must not get an extra rule. ON CONFLICT (membership_id, permission) DO NOTHING.
The widest scope does not open a new branch: the terminal still needs POS_SELL there and every panel action still needs its own permission.

Slice 4, separate migration: ALTER TABLE pos_tickets ADD COLUMN helpers JSONB NOT NULL DEFAULT '[]'. This is a constant default, so PostgreSQL does not rewrite the table. pos_tickets already has tenant isolation, and there is no new table, so no new policy is needed. If a later version moves helpers to a table, it needs account_id, a tenant_isolation policy and FORCE ROW LEVEL SECURITY.

No new index at first. Open checks per branch are few and history is already limited by branch and date. Add (branch_id, waiter_membership_id, closed_at) only if measurement shows a slow history query.

Going back: old server code ignores the extra permission rows and the extra column. Going back to old code removes the restriction, so roles that were limited would see all checks again.

## Kurulan hali: `sunucu/kendi-adisyonu` `9379742c`

Sunucu bitti ve bağımsız denetlendi. Alan ve kod adları aynen geçerlidir. Bu bölüm yukarıdaki taslakla çelişirse bu bölüm geçerlidir.

### Alanlar ve yanıtlar

- GET /pos/terminal/settings: can.allTickets and can.totals (booleans). allTickets=false means OWN mode; totals=false means hide totals and the day-end button.
- GET /pos/floor: top-level scope 'ALL'|'OWN'. In OWN mode each table has others:{count,waiterNames:string[]} for hidden tickets, and tickets/quickTickets hold only visible ones. A table is taken if tickets.length>0 or others.count>0. Ticket summaries carry helpers:[{membershipId,name}].
- Any ticket endpoint: 403 {code:'POS_TICKET_NOT_YOURS',message}, never with a ticket. Close the open ticket and refresh the table plan.
- Command, replay and ops answers may carry access:'LOST'. ticket is then either the last view (after the person's own hand-over, or a queued operation on a ticket they worked on in the last 24 hours) or null (repeated operation). Show it once, close the ticket and drop it from the offline copy. The client may still call POST /pos/tickets/:id/unlock.
- GET /pos/ops/:clientOpId for a ticket that is not visible: {applied:true, ticket:null, payment}. For another person's operation payment and ticketId are null too.
- 409 TABLE_OCCUPIED can now include others:{count,waiterNames}, and tickets can be []. Show message as it comes.
- Shared table: POST /pos/tickets/:id/commands {clientOpId,version,type:'SET_HELPERS',helperIds:uuid[]}. The full list replaces the old one and [] ends sharing; at most 5, not the waiter. ticket.helpers:[{membershipId,name}]. Errors: 400 POS_COMMAND_INVALID, 400 POS_WAITER_INVALID, 403 POS_HELPERS_NOT_ALLOWED. Show it to the waiter, or when can.assignWaiter is true.
- GET /pos/receipts summary has three shapes. No totals: {paidCount,total:null,paidTotal:null,refundedTotal:null,netTotal:null,hidden:true}. Report permission only: today's fields plus scope:'BRANCH' (rows are still only their own). Sees all: unchanged, refundedTotal and netTotal only when there is a refund. Hide the staff filter in OWN mode.
- GET /pos/stream: a change on a hidden ticket arrives as a 'floor' event without ids; reload the table plan. A 'settings' event also comes when the person's permissions changed; reload settings.
- GET /pos/drawers and /pos/day-end for a limited person: limited:true, and control.open/unmatched hold only their own tickets. Without totals also session.opening:null, suggested:null, expenses:[], timeline:[]. POST /pos/day-end and /pos/drawers/:id/close: 403 {code:'POS_TOTALS_NOT_ALLOWED',message}.
- POST /roles and PATCH /roles/:id: optional ownTickets:boolean. Send true when a role gets POS_SELL and must stay limited. To limit an existing role, PATCH its permissions without POS_TICKETS_ALL. Suggested switch text: 'Yalnız kendi adisyonlarını görsün'.
- The personal permission exception request also takes optional ownTickets:boolean when granting POS_SELL.
- Kiosk menu: GET /pos/qr/kiosk?orderType=DINE_IN|TAKEAWAY (optional). The answer has orderTypes:('DINE_IN'|'TAKEAWAY')[]. Ask only when there are two. After the choice, load the menu again with that type because campaign prices can differ. Each GET returns a new session and ticketToken; use the latest.
- Kiosk order: POST /pos/qr/kiosk/quote and /pos/qr/kiosk/order take optional orderType in today's body. 400 {code:'POS_KIOSK_TYPE_CLOSED',message}: reload the menu. 409 if the same requestId is sent with another type.
- Panel menu settings (the /menu save under /pos/delivery/:branchId): optional kioskOrderTypes, 1 or 2 unique values of 'DINE_IN'|'TAKEAWAY'. If the field is missing, the saved value is kept.
- Label for the new history event SET_HELPERS ('Yardımcılar değişti') and for the POS_TICKETS_ALL permission in the web's six languages.

### Denetimden gelen düzeltmeler

- POST /pos/terminal/delivery/customers: [].last.ticket is { orderType: string, total: number | null }. null means the last order is on a ticket this person cannot see. apps/web/src/pages/pos/delivery/AddressBook.tsx:106 calls fmtMoney(total), which by its code would show 0.00 for null: hide the amount instead. Repeating the order needs no change.
- GET /pos/terminal/delivery: couriers[].cash is number | null. null means another courier's cash is hidden. DeliveryScreen.tsx:247 calls fmtMoney(c.cash), which would also show 0.00: hide that part. The Shift type in types.ts needs cash: number | null. The panel board (/pos/delivery/:branchId) still always returns a number.
- POST /pos/tickets/:id/commands with { clientOpId, version, type: 'SET_WAITER', membershipId: <self> }: can now answer 403 { statusCode: 403, code: 'POS_ASSIGN_NOT_ALLOWED', message } for a limited person when the ticket has another waiter and they lack POS_ASSIGN_WAITER. Do not offer 'take the table' to a helper in that case; tickets without a waiter can still be taken.
- POST /pos/replay: a queued SET_WAITER or SET_HELPERS for a ticket the person can no longer see returns { opId, status: 'error', error: { status: 403, code: 'POS_TICKET_NOT_YOURS', message } }. Show it as final, not as something to retry.

### Açık kalan küçük maddeler

- A new role made after the update with refund or payment permissions but without POS_SELL does not get POS_TICKETS_ALL automatically.
- The cash difference record returns the ticket number without a visibility check.
- People with POS_ACCOUNT_MANAGE see customer account entries that are linked to other people's tickets.
- After a hand-over the former waiter cannot finish or cancel a staff-points purchase already in progress.
