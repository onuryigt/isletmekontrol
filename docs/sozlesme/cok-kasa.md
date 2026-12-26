# Aynı şubede birden çok kasa

Taslak sözleşme. "Denetim düzeltmeleri" bölümü altındaki metne göre önceliklidir.

Today one branch has one drawer, and closing that drawer also closes the business day. The database enforces both with unique indexes and a trigger, and nothing can be reopened. The design separates two ideas that are now one: "Kasayı kapat" (count one till session) and "Gün sonu" (close the branch day, take the ÖKC Z, write the finance closing).

A till is an extra row in the existing pos_drawers table. Each terminal belongs to one till, and an empty value means "Ana kasa". The trigger that already guards every cash write will also stamp each payment, refund and cari collection with its till session, so expected cash per till is exact. One small new table, pos_drawer_days, records that a day is closed, so a closed day can be reopened on the same business day and get a second Z part.

A branch with one till and one session keeps today's request, response, calculation path and button flow. A till's Z part is its share of the day's receipt money ("Z payı"). The device Z is still taken once per ÖKC device at Gün sonu, because the Z belongs to the device, not to the till.

An interim count and a forgotten-till warning ship first, as small steps. Neither competitor row shows this set: Kardo has one register closing, and Simpra has one till per device. We add several devices per till, a blind interim count, transfers between tills and a day total that always equals the sum of its tills.

This was a reading study only; no build or test was run.

## Denetim düzeltmeleri

- **high:** A late-synced offline sale is lost from the day-end parts. Part n starts at the closing time of part n-1. A queued offline payment sent after the drawer is reopened closes the ticket with the device's earlier time, so the sale falls before part 2 starts and after part 1 was frozen. It is in neither part, while its cash is in part 2. The rule 'sum of Z shares = receipt total' breaks for the same reason, also across the business-day cutoff. **Yapılacak:** Calculate part n as the whole-day receipts minus what earlier parts already froze, or stamp each sale with the part that counted it. Use the same rule for the fiscal expected amount. Show an 'offline / day difference' line instead of promising equality. Test: part 1 closed, reopened, then an offline payment dated before the close arrives.
- **high:** There is a deploy gap. Migrations run before the new API starts. In that window the old code can close a day without writing a pos_drawer_days row. The new trigger then sees that day as open and the database accepts sales into a closed day. **Yapılacak:** The trigger must also treat a closed session that has snapshot.dayCloseId and no day row as a closed day. Add a repeatable backfill at start-up. Do not rely on the API being stopped during the migration.
- **medium:** Refunds that become final later never get a drawer stamp. A pending device refund is inserted as PENDING and completed by an UPDATE, but the refund trigger runs only on INSERT. **Yapılacak:** Stamp the refund when it becomes successful, by a trigger on that UPDATE or in the shared refund code. Do not block it if the day is closed, because the bank has already returned the money; write it to the next open part and show it as late.
- **medium:** Three guards were missed. Closing the branch or the POS module is blocked only by open tickets, deliveries and drawers with no closing time. When all tills are counted but the day end is not taken, these guards let the branch close with an unfinished day. **Yapılacak:** Block these also while a day has counted tills but no day end. Review the mobile status endpoint in the same slice.
- **medium:** Money without a terminal goes to the main till. After that till is counted, every customer-app or panel payment raises UNCOUNTED_PAYMENTS and makes staff open and count a till for money that was never in it. **Yapılacak:** Put provider-confirmed non-cash payments without a terminal on their own 'no till' line. Take it into the day end automatically with declared equal to the system amount. Only cash should force a recount.
- **medium:** The design is larger than its immediate value and changes the most sensitive money code. The early-close complaint is solved by the first slices. Several tills, transfers and courier cash moves are a separate need. **Yapılacak:** Build slices 1 to 4 first. Release slice 3 alone and compare its totals with the old report on the same data. Start slices 5 and 6 only after it has run live for a while without differences.
- **low:** The foreign key reasoning is wrong. The design says SET NULL would also clear account_id, but PostgreSQL 15 and later can clear one named column, and this repo already does so. **Yapılacak:** Use ON DELETE SET NULL (drawer_session_id). Test permanent account deletion and branch deletion with the new tables.

## Kurallar

- Her şubenin bir 'Ana kasa'sı vardır. Yönetici isterse yeni kasa ekler (ör. 'Bahçe kasası'). Bir şubede en çok 20 açık kayıtlı kasa olur.
- Her cihaz tek bir kasaya bağlıdır. Seçim yapılmadıysa cihaz Ana kasaya bağlıdır. Birden çok cihaz aynı kasayı kullanabilir.
- Tek kasası olan şubede hiçbir şey değişmez: kasa kapanınca bugünkü gibi gün sonu da alınır, Z oluşur.
- Alınan para, parayı alan cihazın kasasına yazılır. Adisyonu başka cihaz açmış olsa da böyledir. Panelden ya da cihazsız alınan ödeme Ana kasaya yazılır.
- Bir kasada aynı anda tek açılış olur. Farklı kasalar aynı anda açık olabilir. Nakit almak için cihazın kendi kasası açık olmalıdır.
- Kasayı kapatmak yalnız o kasayı sayar. Diğer kasalar satışa devam eder. Açık adisyonlar tek bir kasanın kapanmasını engellemez, yalnız gün sonunu engeller.
- Gün sonu için bütün kasalar sayılmış ve kapanmış olmalıdır. Açık adisyon, bekleyen ödeme ve onay kuralları bugünkü gibidir.
- Gün sonu almadan kapatılan kasa aynı gün yeniden açılabilir. Yeni açılışta, aynı kasada en son bırakılan tutar önerilir.
- Gün sonu erken alındıysa yönetici aynı iş günü içinde, neden yazarak günü yeniden açabilir. Sonraki satışlar ikinci Z bölümüne yazılır. İlk Z değişmez.
- Finans kapanışı onaylandıysa gün yeniden açılamaz. Önce panelde kapanış yeniden açılmalıdır. Dünkü ya da daha eski gün yeniden açılmaz.
- Gün yeniden açılıp ikinci kez kapanınca finans kapanışı bütün sayımlardan yeniden hesaplanır. Panelde elle yapılan düzeltmenin yerine geçer; ekran bunu önceden söyler.
- Sayılıp kapanmış kasanın ödemesi silinemez ve yöntemi değiştirilemez. Müşteriye iade yapılır. İade, parayı veren kasadan düşer.
- Ara sayım kasayı kapatmaz. Yalnız eldeki nakit sayılır. Beklenen tutar ve fark, rapor yetkisi olmayan kişiye gösterilmez. Fark kaydedilir ama kasa hesabını değiştirmez.
- Ara sayımı kasanın kasiyeri ya da onay yetkisi olan kişi yapar.
- Kuryedeki nakit, ara sayımda kasada beklenen paradan ayrı gösterilir. Kurye vardiyası bitince para teslim alan kasaya geçer. Üzerinde bu kasanın nakdi olan kurye varken kasa kapanmaz.
- Bir kasadan diğerine para aktarılabilir. Bir kasadan çıkış, diğerine giriş aynı anda yazılır; şubenin toplamı değişmez.
- Çevrimdışı alınan nakit, bağlantı gelince o cihazın kasasında açık olan açılışa yazılır. Kasa kapalıysa ödeme beklemede kalır ve kasayı açma istenir. Gün kapandıysa bugünkü gibi kasa farkı yazılır.
- Bağlantısı kopuk cihazda gönderilmemiş ödeme varsa o cihazın kasası uyarısız kapanmaz. Kişi bilerek kapatabilir.
- Kasa kapalıyken alınan kart ödemeleri kaybolmaz. O kasa sayılmadan gün sonu alınmaz. Gerekirse kasa 0 lira ile açılıp sayılır.
- Kasanın Z payı, o kasada alınan ödemelerden iadeler düşülünce kalan tutardır. Bütün payların toplamı günün fiş toplamına eşittir. ÖKC Z'si her cihaz için gün sonunda bir kez alınır.
- Panelden girilen kasa gideri, tek kasalı şubede bugünkü gibi o kasadan düşer. Çok kasalı şubede kasası bilinmiyorsa gün toplamından düşer ve 'Kasası seçilmemiş gider' diye ayrı görünür.
- İş günü bittiği halde açık kalan kasa ekranda hemen uyarılır. 60 dakika sonra yöneticilere bir kez bildirim gider. İsteyen şube ayrıca 'en çok açık kalma süresi' seçer; bu ayar başlangıçta kapalıdır.
- Dünkü kasa unutulduysa diğer kasalar bugün açılabilir. Dünkü kasa kendi gününe sayılır ve dünün gün sonu ayrıca alınır.
- Kasa silinmez, arşivlenir. Ana kasa ve açık kasa arşivlenemez. Açık kasası olan cihaz başka kasaya taşınamaz.

## Uçlar

### GET /pos/drawers/status

- **İstek:** No body. Terminal and staff headers as today.
- **Yanıt:** {"open":true,"drawerId":"uuid","drawerName":"Bahçe kasası","overdue":false}. open refers to the till of this terminal, for today's business day. overdue=true when that till is open from an earlier business day (then open=false).
- **Hatalar:** 401 and 403 as today.
- **Yetki:** POS_TAKE_PAYMENT (as today)
- **Uyumluluk:** open keeps its name and meaning. With one till the value is the same as today. The offline client may ignore the new fields.

### GET /pos/day-end (alias GET /pos/drawers)

- **İstek:** Optional query: drawerId=uuid (another till of this branch; needs POS_MANAGE). Default: the till of this terminal.
- **Yanıt:** All of today's fields stay. id = selected till, session = its open session or null, closed = the business day is closed, suggested = float left in this till at its last count (single-till branch on a new day: previous finance closing, as today). session gains part, overdue and openedMinutes. New fields:
{"drawer":{"id":"uuid","name":"Ana kasa","main":true},"multi":true,"part":1,
"tills":[{"id":"uuid","name":"Bahçe kasası","main":false,"session":{"id":"uuid","cashier":"Ece","openedAt":"2026-12-21T07:00:00.000Z","businessDate":"2026-12-21","overdue":false},"countedToday":1}],
"canFinishDay":false,"finishBlock":"TILLS_OPEN","canReopenDay":false,"unfinishedDays":["2026-12-20"],
"spotCounts":[{"id":"uuid","actor":"Ece","cash":152000,"createdAt":"2026-12-21T12:00:00.000Z","expected":151500,"diff":500}],
"tillControl":{"pending":0,"pendingVoid":0,"couriers":0,"offline":{"queues":[]},"lateOffline":{"count":0,"cash":0}}}.
multi = more than one unarchived till. canFinishDay = no till is open and at least one counted session is waiting for day end. finishBlock is null, NO_SESSION, DAY_CLOSED, TILLS_OPEN, OPEN_TICKETS, PENDING_PAYMENTS, COURIER_CASH_PENDING, PENDING_APPROVALS or UNCOUNTED_PAYMENTS. unfinishedDays = earlier days with till sessions but no day end. lateOffline = offline payments of this session whose device time is before the session opened. expected and diff inside spotCounts are absent without POS_REPORTS_VIEW. control stays branch-wide (for day end); tillControl covers this till only. With multi=true, expenses lists only this till's expenses.
- **Hatalar:** 404 when drawerId is not in this branch. 403 TILL_OTHER "Bu kasayı yalnız yönetici görebilir."
- **Yetki:** POS_TAKE_PAYMENT or POS_REPORTS_VIEW (as today)
- **Uyumluluk:** Only additions. The screen must treat a missing multi as false (old server).

### POST /pos/drawers/:id/open

- **İstek:** {"opening":50000} (kuruş, 0 to 2000000000), as today.
- **Yanıt:** The session row as today, plus "part":1.
- **Hatalar:** 409 ALREADY_OPEN: "Bu kasa zaten açık." (single till keeps "Şubede açık bir kasa var."); the body also carries "businessDate" and "cashier". 409 DAY_CLOSED "Bu iş günü kapandı." 403 TILL_OTHER "Bu cihaz başka kasaya bağlı." when the till is not this terminal's and the person lacks POS_MANAGE. 404 for an unknown or archived till.
- **Yetki:** POS_TAKE_PAYMENT, and a terminal role that may take payments
- **Uyumluluk:** Same call. New ability: the till may be opened again on the same day if the day itself is not closed.

### POST /pos/drawers/:id/movements

- **İstek:** Today's kinds IN, OUT, DROP and HANDOVER are unchanged. New: {"kind":"TRANSFER","toDrawerId":"uuid","amount":20000,"reason":"Bozuk para"}.
- **Yanıt:** {"ok":true}. TRANSFER writes OUT on the source session and IN on the target session, with the same reference id, in one transaction.
- **Hatalar:** 400 TRANSFER_SAME_TILL "Başka bir kasa seçin." 409 TRANSFER_TARGET_CLOSED "Paranın gideceği kasa aynı iş gününde açık olmalı." 409 DRAWER_REQUIRED. 422 REASON_REQUIRED. 404 for an unknown target till.
- **Yetki:** POS_TAKE_PAYMENT and being the cashier of the source till, or POS_MANAGE
- **Uyumluluk:** Old clients do not send TRANSFER. expected() still sees only IN and OUT.

### POST /pos/drawers/:id/spot-counts

- **İstek:** Exactly one of cash or denominations: {"clientRequestId":"uuid","cash":152000,"note":"Öğlen sayımı"} or {"clientRequestId":"uuid","denominations":[{"value":20000,"count":7},{"value":10000,"count":1},{"value":2000,"count":1}]}. note is optional, max 300 characters.
- **Yanıt:** With POS_REPORTS_VIEW: {"id":"uuid","createdAt":"2026-12-21T12:00:00.000Z","cash":152000,"expected":151500,"diff":500,"courierOutside":0}. Without it: {"id":"uuid","createdAt":"2026-12-21T12:00:00.000Z","cash":152000,"recorded":true}. expected = system cash of the session minus cash still with couriers. The same clientRequestId returns the first record.
- **Hatalar:** 400 when both or neither of cash and denominations are sent, or a banknote value is invalid. 409 DRAWER_REQUIRED "Önce kasayı başlatın." 403 SPOT_COUNT_NOT_ALLOWED "Ara sayımı kasiyer ya da onay yetkisi olan kişi yapabilir."
- **Yetki:** Cashier of the open session with POS_TAKE_PAYMENT, or POS_APPROVE in this branch
- **Uyumluluk:** New route. Stored as a pos_cash_movements row with kind COUNT, which expected() ignores.

### POST /pos/drawers/:id/close and POST /pos/day-end

- **İstek:** Today's body plus optional endDay: {"sessionId":"uuid","cash":190000,"banks":[{"name":"Garanti","amount":450000}],"mobile":0,"carryOver":50000,"reason":"","print":false,"offlineQueueAck":false,"endDay":false}. Missing endDay means true, exactly today's meaning: count this till and take day end. endDay=false counts only this till.
- **Yanıt:** endDay=true: today's body plus "dayEnded":true, "part":1 and "tills":[{"drawerId":"uuid","name":"Ana kasa","sessionId":"uuid","cashier":"Ece","opening":50000,"cash":190000,"carryOver":50000,"diff":{"cash":0,"card":0,"mobile":0},"totalDiff":0,"share":590000}]. With several counted sessions, the top-level cash, card, mobile, diff and system are day totals.
endDay=false: {"dayEnded":false,"sessionId":"uuid","drawer":{"id":"uuid","name":"Bahçe kasası"},"cash":190000,"banks":[],"card":0,"mobile":0,"denominations":[],"diff":{"cash":0,"card":0,"mobile":0},"totalDiff":0,"note":null,"system":{…same keys as today},"share":{"total":140000,"cash":140000,"card":0,"mobile":0,"other":0,"refund":0},"job":null}.
share = ticket payments of this session, without tip and collections, minus successful refunds.
- **Hatalar:** All of today's codes: PENDING_PAYMENTS, COURIER_CASH_PENDING, PENDING_APPROVALS, OPEN_TICKETS, POS_OFFLINE_QUEUE, CLOSING_EXISTS, CLOSING_LINE_REQUIRED, 422 REASON_REQUIRED. With endDay=false only this till is checked, for PENDING_PAYMENTS, COURIER_CASH_PENDING and POS_OFFLINE_QUEUE. New for endDay=true: 409 TILLS_OPEN {"code":"TILLS_OPEN","message":"Önce diğer kasaları kapatın: Bahçe kasası (Ece).","tills":[{"drawerId":"uuid","name":"Bahçe kasası","cashier":"Ece"}]}. 409 UNCOUNTED_PAYMENTS (see day-end/finish). On any error nothing is saved.
- **Yetki:** POS_TAKE_PAYMENT on a payment terminal, and being the cashier or having POS_MANAGE (as today). Closing another terminal's till needs POS_MANAGE.
- **Uyumluluk:** Old web and offline clients keep working. In a multi-till branch an old client gets TILLS_OPEN instead of closing the day by mistake. As today, the staff session of the calling terminal ends after success, in both forms.

### POST /pos/day-end/finish

- **İstek:** {"businessDate":"2026-12-21","print":false,"offlineQueueAck":false}. businessDate is optional: default today; for a forgotten day send a value from unfinishedDays.
- **Yanıt:** Same shape as close with endDay=true, using the counts already saved. Adds "unassignedExpenses":0 (kuruş; panel expenses with no till).
- **Hatalar:** 409 NO_SESSION "Bu gün için sayılmış kasa yok." 409 TILLS_OPEN. 409 UNCOUNTED_PAYMENTS {"code":"UNCOUNTED_PAYMENTS","message":"Bahçe kasası kapalıyken 3 ödeme alındı. Kasayı açıp sayın.","tills":[{"drawerId":"uuid","name":"Bahçe kasası","count":3,"amount":84000}]}. 409 DAY_CLOSED on a second call. OPEN_TICKETS, PENDING_PAYMENTS, COURIER_CASH_PENDING, PENDING_APPROVALS, POS_OFFLINE_QUEUE, CLOSING_EXISTS and CLOSING_LINE_REQUIRED as today.
- **Yetki:** POS_TAKE_PAYMENT on a payment terminal
- **Uyumluluk:** New route. Never needed when a single-till branch uses today's flow.

### POST /pos/day-end/reopen

- **İstek:** {"reason":"Erken kapatıldı, akşam servisi var","approval":{"membershipId":"uuid","pin":"8642"}}. approval is needed only when the signed-in person lacks POS_MANAGE.
- **Yanıt:** {"day":"2026-12-21","part":2,"reopenedAt":"2026-12-21T14:10:00.000Z"}. Afterwards tills are opened with the normal open call.
- **Hatalar:** 409 DAY_NOT_CLOSED "Bu iş günü zaten açık." 409 CLOSING_APPROVED "Finans kapanışı onaylandı. Önce panelde kapanışı yeniden açın." 403 DAY_REOPEN_NOT_ALLOWED "Günü yalnız yönetici yeniden açabilir." 403 POS_APPROVER_INVALID, 423 POS_PIN_LOCKED and the existing wrong-PIN error. 422 REASON_REQUIRED. Only today's business day can be reopened, so the request has no date.
- **Yetki:** POS_MANAGE, or a PIN of a person who has both POS_APPROVE and POS_MANAGE in this branch
- **Uyumluluk:** New route. Today such a branch stays closed until the next business day.

### GET /pos/reports/x and GET /pos-admin/drawers/:branchId

- **İstek:** New optional query on both: sessionId=uuid. It limits money rows to that till session and ignores from and to. All of today's filters are unchanged.
- **Yanıt:** X: today's Stats plus "till":{"drawerId":"uuid","name":"Bahçe kasası","sessionId":"uuid","share":{"total":140000,"cash":140000,"card":0,"mobile":0,"other":0,"refund":0}} when sessionId is given.
Panel: every item in sessions[] gains "drawerId", "drawerName", "part", "overdue" and "spotCounts":[{"id","actor","cash","expected","diff","note","createdAt"}]. New top-level "days":[{"businessDate":"2026-12-21","part":1,"closedAt":"…","closedBy":"Ece","reopenedAt":null,"reopenedBy":null,"reopenReason":null,"dayCloseId":"uuid","total":590000,"zNo":"Z-12","fiscalZ":{…},"unassignedExpenses":0}] and "tillTotals":[{"drawerId":"uuid","name":"Ana kasa","sessions":2,"share":590000,"cashDiff":-500,"totalDiff":-500}]. New timeline kinds: COUNT (amount = counted cash, plus diff), TILL_CLOSE, DAY_REOPEN, COURIER.
- **Hatalar:** 404 when the session is not in this branch.
- **Yetki:** POS_REPORTS_VIEW (as today)
- **Uyumluluk:** Only additions. The meaning of scope=shift does not change; its session is the one of this terminal's till.

### GET /pos-admin/drawers

- **İstek:** As today.
- **Yanıt:** Each branch item gains "tills":[{"id":"uuid","name":"Ana kasa","open":true,"cashier":"Ece","openedAt":"…","businessDate":"2026-12-20","overdue":true}] and "openTooLong":1. alerts may contain the new value POS_TILL_OPEN. drawer gains "maxOpenHours":null. diff becomes the sum over all counted sessions of the day.
- **Hatalar:** As today.
- **Yetki:** POS_REPORTS_VIEW
- **Uyumluluk:** The mobile app reads the same fields and keeps working. With one session, diff is the same number as today.

### PUT /pos-admin/drawers/:branchId/rules

- **İstek:** Today's body plus optional maxOpenHours: {"noSaleLimit":3,"treatPoints":5,"deviation":50,"resetStock":false,"maxOpenHours":18}. Integer 1 to 48, or null for off. A missing field leaves the saved value unchanged.
- **Yanıt:** The rules row as today plus maxOpenHours. Always the main till row.
- **Hatalar:** 400 when out of range.
- **Yetki:** POS_MANAGE
- **Uyumluluk:** Old panel calls do not erase the setting.

### GET, POST, PATCH and DELETE /pos-admin/drawers/:branchId/tills[/:tillId]

- **İstek:** POST {"name":"Bahçe kasası"} (1 to 40 characters). PATCH {"name":"Teras kasası","sortOrder":2}. DELETE has no body and archives the till.
- **Yanıt:** GET: {"tills":[{"id":"uuid","name":"Ana kasa","main":true,"sortOrder":0,"open":false,"terminals":[{"id":"uuid","name":"Kasa 1"}]}]}. POST returns 201 and PATCH 200 with one till in that shape. DELETE: {"ok":true}; its terminals go back to the main till.
- **Hatalar:** 409 TILL_NAME_TAKEN "Bu adda bir kasa var." 409 TILL_LIMIT "Bir şubede en çok 20 kasa olabilir." 409 TILL_OPEN "Önce kasayı kapatın." 409 MAIN_TILL "Ana kasa kaldırılamaz." 404 for another branch or account.
- **Yetki:** GET: POS_REPORTS_VIEW. Changes: POS_MANAGE
- **Uyumluluk:** New routes. :branchId follows the existing style of this controller.

### PATCH /pos/terminals/:id

- **İstek:** New optional field: {"drawerId":"uuid"}, or {"drawerId":null} for the main till.
- **Yanıt:** Terminal view plus "drawerId" and "drawerName".
- **Hatalar:** 400 POS_TILL_INVALID "Kasa bu şubede bulunamadı." 409 TILL_OPEN "Cihazın kasası açık. Önce kasayı kapatın." when the current till has an open session.
- **Yetki:** Same as today's terminal update
- **Uyumluluk:** Optional field. Publishes the existing settings event so the terminal reloads.

### Courier shift end (existing route in delivery.controller.ts:225)

- **İstek:** Existing body plus optional "drawerId":"uuid", the till that received the money. Default: the till of the terminal.
- **Yanıt:** As today plus "receivedBy":{"drawerId":"uuid","name":"Ana kasa","cash":32000}.
- **Hatalar:** 409 TRANSFER_TARGET_CLOSED when the shift has cash and the chosen till is not open for the same business day.
- **Yetki:** As today
- **Uyumluluk:** With one till nothing moves and no new check runs.

### Payment void or edit through ticket commands, offline replay, delivery payment fix

- **İstek:** Unchanged.
- **Yanıt:** Unchanged.
- **Hatalar:** New 409 TILL_CLOSED "Bu ödemenin kasası sayılıp kapandı. Ödemeyi silmek yerine iade yapın." when the payment belongs to a counted session and the day is still open. After day end the existing DAY_CLOSED still comes first.
- **Yetki:** Unchanged
- **Uyumluluk:** Cannot happen while a single-till branch uses today's flow, because there the day closes together with the till.

### GET /finance/closings/form (and closing detail)

- **İstek:** Unchanged.
- **Yanıt:** closing gains "tills":[{"name":"Ana kasa","part":1,"cashier":"Ece","opening":50000,"counted":190000,"carryOver":50000,"totalDiff":0}] and "unassignedExpenses":0. They are present only when the closing came from the sales screen with more than one counted session, and only for people who may see system amounts.
- **Hatalar:** Saving from the panel while sessions exist but day end is not taken: 409 "Önce satış ekranında gün sonunu alın." Today's message for an open till stays.
- **Yetki:** As today
- **Uyumluluk:** Additions only. Totals and lines keep their meaning.

### GET /pos-admin/mobile/notices and notification POS_TILL_OPEN

- **İstek:** Unchanged.
- **Yanıt:** sessions[] items gain "drawerName" and "overdue". Notification: kind POS_TILL_OPEN, entityType BRANCH, link /panel/satis-ekrani/kasa?sube=<branchId>, title "Kasa açık kaldı: {şube}", body "{kasa} {saat} saattir açık. Son kasiyer {ad}. Kasayı sayıp kapatın."
- **Hatalar:** As today.
- **Yetki:** Notice list as today. Notification goes to people with POS_MANAGE in the branch.
- **Uyumluluk:** Several rows per branch are now possible. The old mobile app shows the first one.

## Adımlar

- 1. Interim count: POST /pos/drawers/:id/spot-counts, history label and panel list. No migration. Works for today's single till.
- 2. Forgotten till warning: overdue flag, POS_TILL_OPEN alert, optional maxOpenHours and one notification. Small migration.
- 3. Separate till and day: pos_drawer_days, new trigger, money stamped with a session, endDay=false, day-end/finish, and opening the same till again on the same day. Still one till per branch. This is the main correctness step.
- 4. Reopen an early-closed day: day-end/reopen, second Z part, finance closing recalculated.
- 5. Several tills: till management, terminal's till, per-till close, TILLS_OPEN, transfers and courier cash handover.
- 6. Reports: till filter on X and the panel, till totals, till table in the finance closing, mobile notice with till names.

## Sunucu işleri

- Add drawer/tills.ts with: mainDrawer(tx, scope) (INSERT ... ON CONFLICT DO NOTHING, then read is_main); terminalDrawer(tx, ctx) (the terminal's drawer_id, else main); activeSession(tx, drawerId); isMulti(tx, branchId). Replace every active(tx, branchId) call and every posDrawer upsert or findUnique by branchId with these.
- Payments: in payments.ts:271 (delivery) and :519 (normal) write terminalId: ctx.terminalId on the new column. Refunds and collections already write it.
- Trigger pos_check_drawer: keep the branch shared lock and the day calculation. Then: (1) day closed = a pos_drawer_days row for d or the original day with reopened_at IS NULL; (2) find the till from the terminal, else the main till, and store drawer_id; (3) for a payment update, if the stored session is closed, raise POS8_TILL_CLOSED; (4) cash needs an open session of that till for day d, else POS8_DRAWER_REQUIRED; (5) stamp drawer_session_id only when the money becomes final (status SUCCESS) and the till has an open session of day d. Card money with no open session keeps session null.
- Map POS8_TILL_CLOSED to 409 TILL_CLOSED in DrawerErrors (drawer.controller.ts:17) and in drawerGate (offline.service.ts:125).
- Keep the branch lock 'pos-kasa:'+branchId for open, move, count, close, finish and reopen. One lock is enough and avoids deadlocks between two tills.
- Split close() into countTill() and finishDay(), both inside the same transaction when endDay is true or missing.
- Whole-day path: if the branch has one unarchived till, this is the day's only session, part is 1 and endDay is true, use today's period calculation without change. Then stamp all still-unassigned payments, refunds, collections and register expenses of the day with this session. This guarantees equal numbers for existing branches.
- Session path: first stamp unassigned rows of this till between the day start and now. In a one-till branch also stamp unassigned register expenses. Then compute expected() from rows with drawer_session_id = this session, not from a time window.
- report(): accept filter.sessionId and apply it to payments, the refund query and collections. Sales rows are selected by tickets that have a payment in the session, as the memberId filter does. The till's Z payı comes from payments, because one ticket can be paid at two tills.
- A till-only close checks pending payments, device reversals and refunds of this till, courier shifts holding cash stamped to this session, and offline queues of terminals of this till. It does not check open tickets or approvals.
- finishDay(date): refuse open sessions of that date (TILLS_OPEN) and unassigned final rows (UNCOUNTED_PAYMENTS), run today's checkEnd and offline checks, then write PosDayClose, CashClosing and the pos_drawer_days row.
- Finance totals over sessions: inner = carryOver of every session that is not the last of its till. openingFloat = sum(opening) - sum(inner); countedCash = sum(counted) - sum(inner); carryOver = sum(last carryOver per till). This keeps counted minus opening and money handed over exact, and next day's float is not counted twice. Bank lines with the same name are added. With more than one session denominations is [] and the details stay in systemSnapshot.tills.
- saveClosing(): take the list of counted sessions. If a CashClosing exists, update it only when posSnapshot is set, status is REOPENED and the previous part of that day was reopened. Otherwise keep CLOSING_EXISTS.
- Z parts: part 1 uses from = day start as today. Part n uses from = closed_at of part n-1. CashClosing always uses the whole day; PosDayClose.total and the fiscal plan use only the new part. The existing sum in pos-hub reconciliation then gives the day total.
- Write snapshot.dayCloseId and fiscalZ to every session of the part. retryZ stays on the same route and updates all sessions with that dayCloseId.
- reopenDay(): lock; require today's day row to be closed; refuse an APPROVED finance closing; set reopened_at, reopened_by and reopen_reason; set the CashClosing to REOPENED with the reason. If the earlier fiscal plan is not OK, set its 'to' to that part's closed_at, so a later retry cannot include part 2 receipts. Write an audit entry and a DAY_REOPEN movement.
- Spot count: compute expected() for the open session under the lock, subtract cash of courier shifts that are still open, and store kind COUNT with amount = counted, reference = clientRequestId and detail = {expected,diff,courierOutside,denominations}. Remove expected and diff from every response for people without POS_REPORTS_VIEW.
- Expenses: store drawer_session_id. Editing or deleting an expense of a counted session returns TILL_CLOSED while the day is open.
- Courier shift end: inside the lock, move CASH payments of the shift that sit in an open session of the same day to the receiving till's open session. Write one COURIER movement with from, to and amount in detail only if something moved; expected() must ignore it.
- Finance save guard (closings.service.ts:527): also refuse when the day has drawer sessions but no closed pos_drawer_days row.
- warnings() and pulse(): add up all counted sessions of the day instead of findFirst; add POS_TILL_OPEN for open sessions of an earlier business day or older than maxOpenHours. Add the kind to overview/attention.ts and attention-extras with data {count,names,hours}.
- Add a small scheduler in the style of stock-out-reopen.scheduler.ts, set by POS_TILL_WARN_INTERVAL_MINUTES. It reads accounts through a SECURITY DEFINER function pos_open_till_account_ids(). Send only if updateMany sets open_warned_at from null, so two servers send one notification. Map POS_TILL_OPEN to the FINANCE category in preferences.ts.
- Register PosDrawerDay in db/tenant-filter.ts. Add audit labels and English texts for all new messages.
- Update docs/pos-cevrimdisi.md: the cash gate is per till, not per branch.

## Ekran işleri

- Sales screen, Drawer.tsx: when multi is false, keep today's title, tabs and button "Sayımı kaydet ve Z al". No till name is shown.
- When multi is true, show the till name in the title ("Kasa · Bahçe kasası"). For managers add a till selector that sends drawerId. Post with the selected till's id.
- Cash tab: add the button "Ara sayım". It opens the same banknote grid and keypad used at closing, with the note "Sayım bitene kadar bu kasadan satış yapmayın." After saving: with report permission show counted, expected and difference; otherwise show only "Ara sayım kaydedildi."
- Cash tab, multi only: add "Kasalar arası aktarım" with target till, amount and reason. List only tills that are open on the same day.
- Close tab, multi or a manager choice: two clear buttons, "Yalnız bu kasayı kapat" (endDay=false) and "Kasayı kapat ve gün sonunu al" (endDay=true). Disable the second while other tills are open, with the text "Önce kapanacak kasalar: …".
- Close tab in a single-till branch: keep the main button as it is. Under it add a plain link: "Gün sonu almadan kasayı kapat". Help text: "Aynı gün kasayı yeniden açabilirsiniz."
- For a till-only close, show the checks from tillControl. Show open tickets only as information: "Açık adisyonlar gün sonuna kadar kapatılabilir."
- New day-end view when no till is open and day end is not taken: list each counted till with cashier, time and Z payı, and one button "Gün sonunu al" calling /pos/day-end/finish. Below it: "Kasayı yeniden aç".
- On UNCOUNTED_PAYMENTS show the till, number and amount, plus "Kasayı aç ve say". On TILLS_OPEN show till and cashier names.
- Closed-day view: under the Z card, if canReopenDay show "Günü yeniden aç" with a reason, and a manager PIN when needed. Confirm text: "İlk Z değişmez. Yeni satışlar ikinci bölüme yazılır. Finans kapanışı gün sonunda yeniden hesaplanır; panelde yapılan elle düzeltmeler silinir."
- Forgotten till: if session.overdue, show a warning above the tabs: "Bu kasa {gün} gününden açık kaldı. Nakit alabilmek için önce sayıp kapatın." If unfinishedDays is not empty, offer "{gün} gün sonunu al".
- Closing result screen: for endDay=false title "Kasa kapandı", with the text "Gün devam ediyor." For several tills show one row per till and the day total. Keep the 10 second automatic exit and never store the result.
- If tillControl.lateOffline.count is above 0, show: "{n} çevrimdışı ödeme bu kasa açılmadan önce alınmış. Önceki sayımda fazla görünmüş olabilir."
- Payment and offline screens: keep the DRAWER_REQUIRED handling, but the text names the till: "{kasa} kapalı. Nakit almak için kasayı açın." Handle TILL_CLOSED on payment void and edit by offering "İade yap".
- Settings page Satış ekranı › Cihazlar (PosTerminalsPage): add a select "Kasası", visible only when the branch has more than one till.
- Panel page Kasa ve gün sonu (Panel.tsx): add a section "Kasalar" with add, rename and archive, and the number field "Kasa en çok kaç saat açık kalsın" with an empty value meaning "Kapalı".
- Panel page sessions: group by day and part. Show the till name, cashier, opening, count, difference, Z payı and interim counts. Show the device Z card once per part, not on each till. Above it show the till totals table with "Kasa", "Açılış sayısı", "Z payı" and "Fark".
- PulseCard and home page: show POS_TILL_OPEN as "{n} kasa iş günü bittiği halde açık", with the link "Kasaya bak". When only the hour limit was passed: "{kasa} {saat} saattir açık".
- Finance closing form: if closing.tills exists, show a read-only table "Kasa sayımları" and the line "Kasası seçilmemiş gider".
- Mobile app: add the till name to the open-till notice and show all open tills, not only the first. Not needed for the first release.
- Use the existing labels map in Report.tsx for the new history kinds: COUNT "Ara sayım", TILL_CLOSE "Kasa kapandı", DAY_REOPEN "Gün yeniden açıldı", COURIER "Kurye nakdi teslimi". Label a transfer by its shared reference: "Kasalar arası aktarım".

## Testler

- Regression: pos-drawer-session, pos-day-end, pos-offline-payment, pos-yerel-merkez-odeme, pos-fiscal-fake and pos-fiscal-hugin must pass without changes. In pos-refund.e2e-spec.ts:137 also insert a closed pos_drawer_days row, so the test still means a closed old day.
- Golden comparison: run one single-till day (cash, card, tip, refund, collection, panel expense, card taken before opening) on the old and new code. CashClosing, lines, PosDayClose and the response must be equal.
- Two tills: ticket opened at till A, half paid cash at B and half card at A. Each till expects only its own money. The sum of both Z payı equals receiptTotal.
- Till B closed, till A open: cash on a B terminal gives DRAWER_REQUIRED; the same cash on an A terminal succeeds.
- Closing A with endDay=false while tables are open succeeds. Closing with missing endDay while B is open gives TILLS_OPEN and saves nothing.
- Same till opened twice in one day: suggested equals the first carryOver. The finance closing satisfies countedCash - openingFloat = sum(counted - opening) and carryOver = last carryOver. Also test a second opening that differs from the float left.
- Early day end, reopen, new sales, second day end: two pos_day_closes rows whose sum equals the day's net sales; status in Z reconciliation is a match; one CashClosing for the whole day.
- First Z failed, day reopened, sales made, then retry of the first Z: the retried amount contains only part 1 receipts.
- Reopen is refused for an APPROVED finance closing, for a day that is not closed, without a reason, and for a person without POS_MANAGE. After midnight cutoff the old day cannot be reopened.
- UNCOUNTED_PAYMENTS: card taken on a terminal whose till never opened blocks day end; opening with 0, counting and finishing works.
- Interim count: it does not change expected cash; the same clientRequestId creates one row; a cashier's response, day-end state and timeline contain no expected or diff; cash still with a courier is subtracted.
- Closed till: void and method change return TILL_CLOSED; a refund from another till lowers only that till. A pending card at till B does not block closing till A.
- Transfer: both movements exist or neither; the branch's day difference is unchanged; a transfer to a closed till is refused.
- Courier: the shift is ended at till B while its deliveries were recorded at till A; the cash moves to B. A cannot close before that.
- Offline: a queued cash payment sent after its till was closed and reopened lands in the open session and appears in lateOffline. After day end it becomes a cash difference as today. An origin terminal sent through the branch hub is written to its own till, not the hub's.
- Races: payment and till close at the same time; two day-end finishes at once (one success, one DAY_CLOSED); two simultaneous opens of one till; day end against opening another till.
- Forgotten till: day passes, alert appears at once, notification is sent once after 60 minutes with two scheduler instances. Another till can open today, and yesterday can be finished with businessDate.
- Business days with a cutoff after midnight and a different branch time zone: a card that settles after the cutoff goes to the next day.
- Isolation: another account or branch gets 404 on every new route. pos_drawer_days is not readable with another app.account_id and has FORCE ROW LEVEL SECURITY. terminal.drawerId cannot point to another branch.
- Migration on a copy with old data: every closed session has one closed day row; open sessions stay open; old closed days still refuse writes.
- Web: Drawer.test.tsx single-till snapshot is unchanged; the multi=true flow, an old server without multi, TILLS_OPEN, UNCOUNTED_PAYMENTS, the hidden interim difference and the reopen confirmation.

## Riskler

- Highest risk: the database trigger runs on every ticket, payment, refund and collection. A mistake stops sales in all branches. Release it alone (slice 3), with the golden comparison and the race tests.
- A release gap where old code closes a till without a day row would leave that day open. The migration note gives the protection.
- If a write path forgets terminal_id, its money goes to the main till. The day total stays correct, but the till split is wrong. Test every creation path: normal, delivery, offline, hub, mobile app and panel.
- Late offline cash can make one count too high and a later count of the same till too low. The day total stays correct. The screen explains it with lateOffline; it does not change a finished count.
- One ticket paid at two tills appears in the ticket lists of both till reports. Only Z payı may be added across tills. The report must not add till receipt totals.
- Reopening the day replaces manual edits made on a submitted finance closing. The confirm text says this and the audit log keeps the old values.
- Panel register expenses have no till in a multi-till branch, so the sum of till differences can differ from the day difference by exactly that amount. It is shown as its own line. A till field on the finance expense form can follow later.
- The Z key contains from and to. A plan that is not finished must get its new 'to' value on reopen, or a retry would include part 2 receipts.
- The real behaviour of a physical ÖKC for a second Z on one business day was not tested here. The code uses a second period and a separate document, but confirm it with each supported device before turning reopening on for that device.
- A till that takes only cards while closed blocks day end. This is intended for correct totals, but the message must lead straight to opening and counting.
- One branch-wide lock is used for all tills. Closing takes the lock for the length of the report, so other tills wait briefly, as they do today.
- The new forgotten-till warning is the only visible change for existing single-till branches that keep using today's flow. It appears only when a till is still open after its business day ended.

## Veri geçişi

Split into two migrations, so the code that stops using the branch-unique key is already live before that key is dropped.

Migration A (slice 3):
- CREATE TABLE pos_drawer_days (id uuid PK, account_id uuid, branch_id uuid, business_date date, part int NOT NULL DEFAULT 1 CHECK (part >= 1), closed_at timestamp(3) NOT NULL, closed_by text NOT NULL, closed_by_id uuid, day_close_id uuid, cash_closing_id uuid, snapshot jsonb, reopened_at timestamp(3), reopened_by text, reopened_by_id uuid, reopen_reason text, UNIQUE(account_id,id), UNIQUE(branch_id,business_date,part), FK (account_id,branch_id) to branches ON DELETE CASCADE).
- ENABLE and FORCE ROW LEVEL SECURITY, with policy tenant_isolation USING and WITH CHECK (account_id = app_current_account_id()), as in 20270301001300_pos_8_kasa.
- pos_drawer_sessions: ADD part int NOT NULL DEFAULT 1 and open_warned_at timestamp(3) (open_warned_at may ship earlier, with slice 2). DROP CONSTRAINT pos_drawer_sessions_branch_id_business_date_key; add an index on (branch_id,business_date). Replace pos_drawer_active with UNIQUE(drawer_id) WHERE closed_at IS NULL.
- pos_ticket_payments: ADD terminal_id, drawer_id and drawer_session_id, all nullable. pos_refunds and pos_account_entries: ADD drawer_id and drawer_session_id. expenses: ADD drawer_session_id.
- Add partial indexes on drawer_session_id WHERE NOT NULL, and foreign keys (account_id, drawer_session_id) to pos_drawer_sessions as NOT VALID and then VALIDATE. Do not use ON DELETE SET NULL on these pairs, because it would also clear account_id.
- pos_cash_movements: no schema change for interim counts.
- Backfill one pos_drawer_days row for each closed session: closed_at, closed_by, day_close_id from snapshot->>'dayCloseId', part 1. The source table has forced row security, so use NO FORCE around the insert and restore FORCE afterwards, as the same old migration does for roles.
- CREATE OR REPLACE FUNCTION pos_check_drawer in the same migration, after the backfill. The existing triggers keep their names.
- Old money rows are not backfilled. A session open during the deploy is handled because null till means main till and unassigned rows are stamped at closing.

Migration B (slice 5):
- pos_drawers: ADD name text NOT NULL DEFAULT 'Ana kasa', is_main boolean NOT NULL DEFAULT true, sort_order int NOT NULL DEFAULT 0, archived_at. DROP CONSTRAINT pos_drawers_branch_id_key. Add UNIQUE(branch_id) WHERE is_main and UNIQUE(branch_id, lower(name)) WHERE archived_at IS NULL.
- After existing rows are filled, change the default of is_main to false.
- pos_terminals: ADD drawer_id with FK (account_id,drawer_id) to pos_drawers(account_id,id), no delete action. Tills are archived, never deleted.

Earlier small migration (slice 2): pos_drawers.max_open_hours int NULL CHECK (1..48), pos_drawer_sessions.open_warned_at, and function pos_open_till_account_ids().

Check the constraint names on the real database before release. The old API must not close a till between migration A and the restart, because it would not write the day row; stop the API during this short step, or run the backfill insert again right after the restart (it is safe to repeat with ON CONFLICT DO NOTHING).
