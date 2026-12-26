# E-postasız kasa personeli

Taslak sözleşme. "Denetim düzeltmeleri" bölümü altındaki metne göre önceliklidir.

Design: a manager adds a till-only person with name, role, branch and PIN; no e-mail, no panel sign-in, and the person can sell at once.

How it works: the person still gets a normal User and Membership row, so sales, shifts, attendance, pay rates, staff ledger, role limits and approvals keep working by membershipId without change. The only new fact is that the User has no e-mail and belongs to one account (users.till_account_id). With no e-mail and an unusable password, panel login and password reset cannot reach that person.

What the server must add:
- A permission ceiling inside Access, so that a later role edit or personal exception can never give a PIN-only person manager powers.
- PIN uniqueness inside the branch, and a lock on the PIN row so that parallel guesses cannot pass the 5-try limit.
- PIN removal when the person leaves.
- Conversion to a full member on the same Membership, so history stays.
- Clock-out and breaks at the till; today the till can only clock in.

Better than the competitors: the system can generate the PIN, nobody can view a stored PIN (Kardo shows it), the person can choose their own PIN at the till, and moving to a panel account loses no sales or attendance history.

No new table is needed. The migration changes users, invitations and pos_staff_pins, and adds one enum value. One release-order rule matters: the null-safe code must be live before the first till-only person is created, because the older Prisma client cannot read a null e-mail.

Nothing was built, run or tested; this comes from reading the code.

## Denetim düzeltmeleri

- **high:** TILL_PERMISSIONS does not contain POS_TICKETS_ALL. When kendi-adisyonu adds that permission to roles, either tillRoleProblem rejects the 'Personel' role and no till staff can be added, or the ceiling silently drops it and every till-only person sees only their own checks. **Yapılacak:** Whichever design lands second adds POS_TICKETS_ALL to TILL_PERMISSIONS. Add a test that every built-in role template with POS_SELL is still accepted for till-only staff and loses no till permission.
- **medium:** The slices have very different value and risk. Adding a person without e-mail and safe PIN login is the need. Attendance from the till, personal data erasure and the wizard can wait. The PIN counter weakness exists today for everyone. **Yapılacak:** Ship the row lock now as a security fix. Then slices 1 and 3. Leave 5, 7 and 8 for later. Put the rollback rule in the release note: old code cannot handle a person without an e-mail.
- **low:** The 'today' text is wrong about one place. It lists the customer-app service as building access from a member's permissions. That is a fixed system access with one permission and does not need the till-only rule. A platform-side place that builds an Access should be reviewed instead. **Yapılacak:** Remove mobile-pos from the list of places to change and review platform.service.ts:308.

## Kurallar

- Kasa personeli ad, rol, şube ve PIN ile eklenir. E-posta, telefon ve parola istenmez. Kaydedildiği anda kasada adı görünür ve satış yapabilir.
- Kasa personeli panele ve telefon uygulamasına giremez. Giriş, parola sıfırlama ve telefondan QR onayı bu kişi için çalışmaz.
- Ekleyen kişinin seçilen her şubede hem 'Kişi davet et' hem 'PIN yönet' yetkisi olmalı. Kendi yetkisinden geniş rol veremez.
- Kasa personeli yalnız şubeye bağlanır (1-20 şube); işletmenin tamamına bağlanamaz. Yeni açılan şubeye kendiliğinden yetkisi olmaz.
- Rolde 'Satış ekranında satış yap' izni olmalı. İzinler yalnız şube ya da kendi kapsamında olabilir ve kasada kullanılabilenlerle sınırlıdır.
- Kasa personeline verilemeyenler: başkasının işlemini onaylama, PIN ve katalog yönetimi, kasa ve satış raporları, cari hesap yönetimi ve bütün yönetici izinleri. Bu işler için kişi panel üyesine çevrilir.
- Rol sonradan genişletilse ya da kişiye özel izin verilse bile bu sınır aşılmaz. Sunucu fazla izni kasa personelinde her istekte yok sayar.
- Yetkisini aşan işlem bugünkü gibi yürür: yetkili kişi kasada kendi PIN'iyle ya da uzaktan onaylar. Kasa personeli kendi işlemini onaylayamaz.
- PIN 4-6 rakamdır. 'PIN'i sistem üretsin' seçilirse 6 haneli PIN üretilir ve yalnız bir kez gösterilir. Kayıtlı PIN'i kimse göremez, yalnız yenisi verilir.
- Aynı şubede satış yapabilen iki etkin kişi aynı PIN'i alamaz. Uyarı, PIN'in kimde olduğunu söylemez. Bir kişi 24 saatte 3 kez kullanılan PIN'e denk gelirse elle PIN belirleyemez; sistem üretir.
- Önceden aynı olan PIN'ler bozulmaz. Bu kişiler bugünkü gibi adlarını seçerek girer. Şube değişikliğiyle oluşan çakışmada da böyle olur.
- 5 hatalı denemede PIN 15 dakika kilitlenir. Yöneticinin yeni PIN vermesi kilidi açar. Aynı anda yapılan denemeler sınırı aşamaz.
- PIN'i yönetici verdiyse kişi ilk girişte kendi PIN'ini belirlemeye çağrılır. 'Sonra' diyebilir; iş durmaz.
- Satış, tahsilat, iptal ve onay kayıtlarında kişinin kendi adı görünür. Ekleme, PIN, rol, şube, ayrılış ve üyeliğe çevirme işlem geçmişine yazılır. PIN hiçbir kayda yazılmaz.
- İşten ayrılış kaydedilince kişi aynı anda kasadan düşer, PIN'i silinir, geçmişi kalır. Yeniden işe alınınca yeni PIN verilir. PIN silme panel üyesi olan personelde de geçerlidir.
- Ayrılıştan önce açık kasa, açık adisyon ve açık mesai gösterilir. Bunlar uyarıdır, ayrılışı engellemez. Yönetici önce kasayı saydırmalı ve çevrimdışı kasaları eşitlemelidir.
- Satış, mesai ya da ödeme kaydı olan kasa personeli silinemez; ayrılışı kaydedilir. Yanlış eklenen ve hiç kaydı olmayan kişi silinebilir.
- Vardiya, izin, ücret, avans ve puantaj panel üyesiyle aynı çalışır. İzni yönetici girer. Kişi kasadan PIN'le giriş, çıkış ve mola yapar.
- Panel üyesine çevirmek için e-posta daveti gönderilir. Kişi kabul edene kadar kasa personeli olarak çalışır. Kabul edince geçmişi, ücreti ve PIN'i aynı kalır.
- Ters yönde çevirme yoktur: panel üyesi kasa personeline döndürülemez.
- Kasa personeli hesap sahibi olamaz. Okuyamayacağı duyuru ve belge onayı listelerine de girmez.
- Bir şubede en çok 100 etkin kasa personeli olabilir. Bu bir güvenlik sınırıdır; ek ücret alınmaz.
- Eklerken yalnız ad istenir. Kimlik no, banka ve adres isteğe bağlıdır; özlük dosyasında ayrı yetkiyle tutulur.
- Ayrılan kasa personelinin kişisel bilgileri istek üzerine silinebilir: adı 'Silinmiş personel' olur; özlük bilgisi, belge ve fotoğraf silinir. Eski fiş ve adisyonlarda o gün basılan ad ticari kayıt olarak kalır.

## Uçlar

### GET /members/till/options

- **İstek:** No body and no query. Header X-Account-Id, as on every panel request.
- **Yanıt:** 200 {"roles":[{"id":"uuid","name":"Personel","description":"Kendi vardiyasını, görevlerini ve mesaisini görür.","allowed":true,"blockedReason":null,"blockedPermissions":[]},{"id":"uuid","name":"Vardiya Sorumlusu","description":null,"allowed":false,"blockedReason":"NOT_TILL_PERMISSION","blockedPermissions":[{"permission":"TASK_MANAGE","scope":"BRANCH","label":"Görev ve kontrol listesi yönet"}]}],"branches":[{"id":"uuid","name":"Merkez","businessId":"uuid","businessName":"Kafe","activeTillStaff":12,"limit":100}]}
blockedReason: NO_SELL | NOT_TILL_PERMISSION | ABOVE_YOUR_RIGHTS | null. If several apply, the first in this order is returned. blockedPermissions is filled only for NOT_TILL_PERMISSION. The owner role is never listed. branches holds only active branches where the caller covers both MEMBER_MANAGE and POS_MANAGE.
- **Hatalar:** 403 {code:"MODULE_DISABLED",module:"POS"} when the POS module is off. 403 without a code when a permission is missing.
- **Yetki:** MEMBER_MANAGE and POS_MANAGE. ROLE_VIEW is not needed, so a branch manager can use the form.
- **Uyumluluk:** New endpoint. An older server answers 404: hide the 'Kasa personeli ekle' button.

### POST /members/till

- **İstek:** {"id":"7b1f0c7e-3c52-4a53-9a39-0f6c1f0f2a11","fullName":"Ali Demir","roleId":"uuid","branchIds":["uuid"],"pin":"5829","hiredOn":"2026-12-21","shiftEnabled":true}
id: UUID made by the screen when the form opens. It becomes the membership id and makes a retry safe. Keep the same id when resending after a lost answer; make a new id for a new person.
fullName: trimmed, 2-120 characters. branchIds: 1-20 different ids. pin: optional string of 4-6 digits; leave it out and the server generates a 6-digit PIN. hiredOn: optional YYYY-MM-DD, same limits as the existing hire date. shiftEnabled: optional, default true.
- **Yanıt:** 201 with header Cache-Control: no-store. {"member":{"id":"7b1f0c7e-3c52-4a53-9a39-0f6c1f0f2a11","status":"ACTIVE","loginType":"TILL","user":{"id":"uuid","fullName":"Ali Demir","email":"","phone":null},"role":{"id":"uuid","name":"Personel","isOwner":false},"units":[{"businessId":null,"branchId":"uuid"}],"hiredOn":"2026-12-21","shiftEnabled":true,"leftOn":null,"leaveReason":null},"pin":"583914","replayed":false}
pin is filled only when the server generated it, and only in this one answer; otherwise null. The same id with the same fullName, roleId and branchIds returns the existing person with replayed:true and pin:null, and creates nothing.
- **Hatalar:** 400 {code:"POS_PIN_WEAK"} for a weak PIN.
400 {code:"TILL_ROLE_NOT_ALLOWED",blockedReason,blockedPermissions,message:"Bu rol kasa personeline verilemez. Yalnız kasada kullanılan izinleri olan bir rol seçin."}.
400 {code:"TILL_BRANCH_INVALID",message:"Şube bulunamadı ya da kapatılmış."}.
403 {code:"TILL_BRANCH_FORBIDDEN",message:"Bu şubede kasa personeli ekleme yetkiniz yok."}.
403 {code:"MODULE_DISABLED",module:"POS"}.
409 {code:"POS_PIN_TAKEN",message:"Bu PIN kullanılamıyor. Başka bir PIN yazın ya da sistem üretsin."}.
409 {code:"TILL_STAFF_LIMIT",branchId,branchName,limit:100,message:"Bu şubede en çok 100 etkin kasa personeli olabilir."}.
409 {code:"TILL_STAFF_ID_USED",message:"Bu kayıt daha önce başka bilgilerle gönderilmiş. Formu yeniden açın."}.
429 {code:"POS_PIN_TRY_LIMIT",message:"Bugün elle PIN belirleyemezsiniz. PIN'i sistem üretsin."}.
Field format errors keep the existing 400 shape without a code. The general rate limit is 60 requests per user per hour.
- **Yetki:** MEMBER_MANAGE and POS_MANAGE over every branch in branchIds; the role must also pass access.canGrant. A verified e-mail is not required, because nothing is mailed.
- **Uyumluluk:** New endpoint. POST /invitations stays as it is.

### GET /members, GET /personnel/people, GET /personnel/people/:id, GET /members/:id/profile (new field)

- **İstek:** Unchanged.
- **Yanıt:** Each person gets one new field, loginType: "PANEL" | "TILL". It sits next to status in the /members rows and in the person object of the other answers. For TILL, user.email is the empty string "", never null.
- **Hatalar:** Unchanged.
- **Yetki:** Unchanged.
- **Uyumluluk:** Additive. The empty string is deliberate: open browser tabs and installed mobile apps treat email as text, and null would crash the search. A missing loginType means PANEL.

### PATCH /members/:id (extended)

- **İstek:** Existing fields roleId, units and status, plus the new optional fullName (2-120). fullName is accepted only for loginType TILL. For TILL, units must be [{"branchId":"uuid"}] entries, 1-20.
Example: {"fullName":"Ali Demirci","units":[{"branchId":"uuid"}]}
- **Yanıt:** Unchanged shape.
- **Hatalar:** Existing errors, plus: 400 {code:"TILL_ROLE_NOT_ALLOWED"}; 400 {code:"TILL_UNITS_BRANCH_ONLY",message:"Kasa personeli yalnız şubeye bağlanır."}; 400 {code:"MEMBER_NAME_LOCKED",message:"Panel üyesi adını kendi hesabından değiştirir."}; 409 {code:"TILL_STAFF_LIMIT"} when the person is made active or moved to a full branch.
- **Yetki:** MEMBER_MANAGE over old and new branches, as today. Making a TILL person active or changing their branches also needs POS_MANAGE over the resulting branches.
- **Uyumluluk:** PANEL members behave as before.

### PUT /pos/staff/:membershipId/pin (extended)

- **İstek:** Either {"pin":"5829"} as today, or {"generate":true}. Exactly one of the two.
- **Yanıt:** 200 {"ok":true,"pin":null} or, with generate, {"ok":true,"pin":"583914"}. Header Cache-Control: no-store.
- **Hatalar:** Existing errors, plus: 400 {code:"POS_PIN_INPUT",message:"PIN yazın ya da sistemin üretmesini seçin."} when both or neither are sent; 409 {code:"POS_PIN_TAKEN"}; 429 {code:"POS_PIN_TRY_LIMIT"}.
- **Yetki:** POS_MANAGE, as today.
- **Uyumluluk:** Old screens still send {pin} and ignore the extra answer field. New behaviour: a PIN already used in the same branch is refused; the old screen shows the server message. PUT /pos/me/pin gets the same two PIN errors and keeps its body.

### DELETE /members/:id (changed for TILL only)

- **İstek:** No body.
- **Yanıt:** 200 {"deleted":true}. For TILL the User row is deleted too.
- **Hatalar:** Existing errors, plus 409 {code:"TILL_STAFF_HAS_HISTORY",message:"Bu kişinin satış, mesai ya da ödeme kaydı var. Silmek yerine işten ayrılışını kaydedin."}.
- **Yetki:** MEMBER_MANAGE, as today.
- **Uyumluluk:** PANEL members behave as before.

### GET /personnel/people/:id/departure-check

- **İstek:** No body.
- **Yanıt:** 200 {"openAttendance":{"branchName":"Merkez","clockInAt":"2026-12-21T07:58:00.000Z"},"openDrawers":[{"terminalName":"Kasa 1","branchName":"Merkez","openedAt":"2026-12-21T08:01:00.000Z"}],"openTickets":3,"hasPin":true}. openAttendance is null when there is none. openTickets counts open tickets where the person is the waiter; if a ticket has no waiter, the opener counts.
- **Hatalar:** 404 'Kişi bulunamadı.' and 403, as in the departure endpoint.
- **Yetki:** MEMBER_MANAGE over the person, the same check as departure.
- **Uyumluluk:** New endpoint. If it fails or answers 404, show the departure dialog without the warnings.

### POST /personnel/people/:id/departure (changed effect)

- **İstek:** Unchanged: {"leftOn":"2026-12-21","reason":"RESIGNED","note":null,"removeFutureShifts":true}
- **Yanıt:** Existing answer plus "pinRemoved": true | false.
- **Hatalar:** Unchanged.
- **Yetki:** Unchanged.
- **Uyumluluk:** The PIN and till sessions are now removed for TILL and PANEL people, and a waiting panel invitation for the person is cancelled. After POST /personnel/people/:id/rehire the manager must give a new PIN.

### POST /pos/session and POST /pos/session/pin (new answer field)

- **İstek:** Unchanged.
- **Yanıt:** Existing {sessionToken, expiresAt, staff} plus "pinChangeSuggested": true when a manager or the system set the PIN and the person has not chosen their own yet.
- **Hatalar:** Unchanged.
- **Yetki:** Paired terminal, as today.
- **Uyumluluk:** Additive. A missing field means false.

### PUT /pos/terminal/my-pin

- **İstek:** Headers Authorization: Bearer ipt_... and X-Pos-Session: pss_.... Body {"currentPin":"583914","newPin":"7402"}
- **Yanıt:** 200 {"sessionToken":"pss_...","expiresAt":"2026-12-21T22:00:00.000Z","staff":{"membershipId":"uuid","name":"Ali Demir","initials":"AD"},"pinChangeSuggested":false}. The old session stops working at once: store the new token before any other request.
- **Hatalar:** 401 {code:"POS_SESSION_REQUIRED"}. 403 {code:"POS_CURRENT_PIN_INVALID",attemptsLeft:4,message:"Şimdiki PIN hatalı. 4 deneme hakkınız kaldı."}; it is 403 because 401 means the session is lost. 423 {code:"POS_PIN_LOCKED",lockedUntil}. 400 {code:"POS_PIN_WEAK"}. 409 {code:"POS_PIN_TAKEN"}. 429 {code:"POS_PIN_TRY_LIMIT",message:"Bugün yeni PIN belirleyemezsiniz. Yöneticinizden PIN isteyin."}.
- **Yetki:** The person's own PIN session. TILL and PANEL people can both use it.
- **Uyumluluk:** New endpoint; online only. The offline PIN record on the device must be renewed with the new token.

### POST /pos/terminal/attendance

- **İstek:** Same two POS headers. {"action":"in"} | {"action":"out"} | {"action":"break-start","breakTypeId":"uuid"} | {"action":"break-end"}. Optional after a CONFIRM_REQUIRED answer: "confirm":"EARLY_IN"|"LATE_OUT"|"EARLY_OUT", "overtime":true, "overtimeNote":"..." (max 300). breakTypeId is optional. Location is not asked: the paired terminal shows which branch this is.
- **Yanıt:** 200 {"action":"in","record":{...existing attendance record, clockInMethod:"TERMINAL"}} or {"action":"out","record":{...}}, {"action":"break-start","break":{...},"allowance":{...},"breakTypes":[...]}, {"action":"break-end","break":{...},"allowance":{...}}. closedMissingClockOut:true is added when an old forgotten record was closed.
- **Hatalar:** 403 {code:"ATTENDANCE_NOT_ALLOWED",message:"Rolünüzde mesai girişi izni yok."}. 409 {code:"CONFIRM_REQUIRED",kind,minutes,message,shift}: show message, then repeat the request with confirm = kind. Existing 409 codes: ALREADY_IN, NOT_IN, OPEN_ELSEWHERE, QR_DUPLICATE, ALREADY_ON_BREAK, NOT_ON_BREAK, BREAK_DISABLED, BREAK_ALLOWANCE_EXHAUSTED. 401 POS_SESSION_REQUIRED and 403 ACCOUNT_READ_ONLY as on other till writes.
- **Yetki:** The person's own PIN session with ATTENDANCE_SELF.
- **Uyumluluk:** New endpoint. POST /pos/terminal/clock-in stays for older tills. Screens must show 'Kasa' for method TERMINAL and must not fail on an unknown method.

### GET /pos/terminal/work (new answer field)

- **İstek:** Unchanged.
- **Yanıt:** Existing answer plus "me":{"clockedIn":true,"clockInAt":"2026-12-21T07:58:00.000Z","onBreak":false,"breakStartedAt":null}, or "me":null when the person has no ATTENDANCE_SELF.
- **Hatalar:** Unchanged.
- **Yetki:** Unchanged.
- **Uyumluluk:** Additive. When me is missing, keep today's single 'Mesaiyi başlat' button.

### POST /members/:id/panel-invitation

- **İstek:** {"email":"ali@example.com","roleId":"uuid"}. roleId is optional; left out, the current role stays.
- **Yanıt:** 201 {"id":"uuid","membershipId":"uuid","email":"ali@example.com","expiresAt":"2026-12-28T10:00:00.000Z","token":"...","emailed":true}, the same shape as POST /invitations plus membershipId. A new request cancels the person's previous waiting invitation.
- **Hatalar:** 400 {code:"MEMBER_ALREADY_PANEL",message:"Bu kişi zaten panel üyesi."}. 409 {code:"MEMBER_NOT_ACTIVE",message:"Pasif ya da ayrılmış kişi panel üyesi yapılamaz."}. 409 {code:"MEMBER_EMAIL_IN_ACCOUNT",message:"Bu e-posta hesaptaki başka bir kişiye ait."}. 403 for a role wider than the caller's, the owner role, or an unverified caller e-mail, as in POST /invitations.
- **Yetki:** MEMBER_MANAGE over the person's branches; verified e-mail of the caller.
- **Uyumluluk:** New endpoint. GET /invitations rows gain membershipId and memberName, both null for normal invitations. The existing resend and revoke endpoints work on this invitation too.

### POST /invitations/accept (changed effect for a conversion invitation)

- **İstek:** Unchanged: token, plus fullName, password, acceptTerms and acceptPrivacyNotice for a new user; or the signed-in user with the same e-mail.
- **Yanıt:** Unchanged. membershipId is the person's existing membership id.
- **Hatalar:** Existing errors. 404 'Davet bulunamadı veya süresi doldu.' also when the person has left or was made passive meanwhile. 409 'Bu hesaba zaten üyesiniz.' when the signed-in user is already a member.
- **Yetki:** Public with the token, as today.
- **Uyumluluk:** The invitation preview answer gains memberName (null for normal invitations); the screen can prefill the name with it.

### POST /members/:id/erase

- **İstek:** {"confirmName":"Ali Demir"}
- **Yanıt:** 200 {"erased":true}
- **Hatalar:** 400 {code:"CONFIRM_NAME_MISMATCH",message:"Yazdığınız ad kişinin adıyla aynı değil."}. 409 {code:"TILL_STAFF_NOT_DEPARTED",message:"Önce kişinin işten ayrılışını kaydedin."}. 400 {code:"ERASE_TILL_ONLY",message:"Panel üyesi kendi hesabını kendisi siler."}.
- **Yetki:** MEMBER_MANAGE and PERSONNEL_MANAGE over the person.
- **Uyumluluk:** New endpoint. It cannot be undone.

## Adımlar

- 1. Groundwork, no visible change: migration, optional e-mail in the code, loginType and empty e-mail in answers, null-safe web lists. Must be live everywhere before slice 3.
- 2. PIN safety, useful alone: row lock against parallel guesses, uniqueness inside the branch, system-generated PIN with one-time display, and PIN removal on departure.
- 3. Main feature: permission ceiling, options and create endpoints, 'Kasa personeli ekle' dialog, badge and filter, edit and delete rules, departure check, and exclusion from announcements, document approvals and ownership.
- 4. Own PIN at the till: pinChangeSuggested, my-pin endpoint and dialog.
- 5. Clock-out and breaks at the till through the existing scan rules, with method 'Kasa' in the attendance lists.
- 6. 'Panel üyesi yap': conversion invitation and accept on the same membership.
- 7. Privacy: erase personal data of a departed till-only person, and cleanup of names kept after conversion.
- 8. Setup wizard: rows without e-mail are added as till staff.

## Sunucu işleri

- Migration and Prisma: make User.email optional, and add User.tillAccountId, Invitation.membershipId, Invitation.previousUserId, PosStaffPin.temporary and the AttendanceMethod value TERMINAL. Details are in 'migration'.
- Read safety: fix every place the compiler reports for a null e-mail. In people answers return email ''. In person.ts matchesQuery and in search, treat null as ''. Leave people without e-mail out of report subscription and ownership candidates. ownership.transfer must also refuse a till-only target with code TILL_CANNOT_OWN.
- Access ceiling: add tillOnly?: boolean to AccessInput. In the constructor, after role and exceptions are merged, keep only permissions in a new constant TILL_PERMISSIONS and only with scope BRANCH or OWN. Pass tillOnly from user.tillAccountId in access.service.ts, pos/members.ts and notifications/recipients.ts. In access.service.ts do not add region-manager branches for till-only people.
- TILL_PERMISSIONS (new file apps/api/src/access/till-permissions.ts): POS_SELL, POS_TAKE_PAYMENT, POS_REPRINT, POS_TABLE_TAKEOVER, POS_STOCK_OUT, POS_ASSIGN_WAITER, POS_MOVE_TABLE, POS_MERGE_TABLE, POS_MOVE_LINES, POS_TREAT, POS_VOID, POS_TICKET_CANCEL, POS_WASTE, POS_DISCOUNT, POS_PRICE_OVERRIDE, POS_PRICE_INCREASE, POS_PAYMENT_VOID, POS_PAYMENT_EDIT, POS_REFUND, POS_UNPAID, POS_LOYALTY, POS_REOPEN, POS_CASH_DRAWER, LOYALTY_OPERATE, BUSINESS_VIEW, BRANCH_VIEW, SHIFT_VIEW, ATTENDANCE_SELF, ATTENDANCE_VIEW, LEAVE_REQUEST, TASK_VIEW, COUNT_SUBMIT, BONUS_SELF. Export tillRoleProblem(role), used by options, create and PATCH. PermissionOverridesService.set refuses a GRANT outside this list for a till-only person.
- PIN helper in staff.service.ts: assignPin(tx, {accountId, membershipId, branches, pin?, actorUserId, setByName, temporary}). It takes pg_advisory_xact_lock on 'pos-pin:'+accountId, loads the PINs of active people who can sell in any of the target's branches, skips the target's own row, and compares with verifyPassword. Use it for create, setPin, setMyPin and my-pin. The invitation PIN is checked the same way when the invitation is created.
- With no pin, generate 6 digits with crypto.randomInt until pinProblem is null and there is no match, at most 20 tries. Set temporary=true when a manager or the system sets it, and false when the person sets it. Run these transactions with timeoutMs 15000.
- On a match, return the error from the transaction and throw it after commit, as login already does, so that the audit row pos.pin_taken stays. Before a chosen PIN is checked, count the actor's pos.pin_taken rows in the last 24 hours; at 3 or more answer POS_PIN_TRY_LIMIT. Generated PINs skip this limit.
- Lockout fix: in login and in pin-check.ts verifyPin, first run SELECT id FROM pos_staff_pins WHERE account_id=... AND membership_id=... FOR UPDATE, then read the row.
- New TillStaffService in apps/api/src/members: options, create, panelInvite, erase. Register the literal routes members/till and members/till/options in MembersController before the members/:id routes.
- Create, in one transaction: check POS module, branches, role, canGrant and limit; answer a repeated id; create User {fullName, email:null, passwordHash:'!', tillAccountId}, Membership with the given id, units and PIN; write audit member.till_created with role, branch ids and whether the PIN was generated. Never put the PIN in audit, logs or diagnostics. Take the advisory lock before the limit check, so parallel requests cannot exceed 100.
- PATCH and DELETE in members.service.ts: apply the till rules from the contract. The history check for DELETE looks at attendance records, sales, staff ledger entries, drawer sessions and tickets opened or served by the membership.
- Departure in personnel.service.ts: delete PosStaffPin and the person's PosAccessGrant rows, and revoke waiting invitations with this membershipId. Keep PosStaffLogin rows. Add departureCheck next to it.
- PATCH status DISABLED also deletes the person's PosAccessGrant rows. The PIN stays, because passive is temporary.
- Terminal: add PUT my-pin and POST attendance to terminal-access.controller.ts. my-pin checks the current PIN with the same row lock and counter, calls assignPin and then staff.issue. Attendance calls a new public AttendanceService.fromTerminal(access, terminalId, dto), which uses the existing scan with method TERMINAL. Map break-start to mode break / action in, and break-end to mode break / action out. Allow the terminal lookup in scan for method TERMINAL.
- Conversion: panelInvite writes an Invitation with membershipId and the person's units. In acceptInvitation, when inv.membershipId is set, lock the membership and require ACTIVE and still till-only.
- Conversion, new user: update the same User row with e-mail, name, password hash and emailVerifiedAt, clear tillAccountId, and record the legal acceptance. Conversion, existing user: point membership.userId to that user, store the old id in invitation.previousUserId and keep the old User row, so past audit rows still show a name. In both cases set the role from the invitation, keep the units and PIN, and write audit member.panel_joined.
- Accept order: the current code calls tx.user.create before the membership check. Branch before that point for conversions.
- Privacy: move the profile, document, notification and photo deletion out of deleteMe into a shared function and use it in erase. Erase also renames the User to 'Silinmiş personel' and writes audit member.erased without the name. deleteMe also renames users found through invitations.previousUserId for the person's memberships. The account export lists loginType and works with an empty e-mail.
- Announcements people() and ack-documents context(): add where user.tillAccountId is null, so read rates and approval lists do not wait for people who cannot open them.
- Add the new audit actions to AUDIT_ACTIONS and all new messages to the six dictionaries under apps/api/src/i18n/locales; src/i18n has a spec that checks for missing keys.

## Ekran işleri

- Types (apps/web/src/api/types.ts): add loginType?: 'PANEL' | 'TILL' to Member and PersonView, and 'TERMINAL' to the clock-in and clock-out method types.
- Null safety first: use (m.user.email ?? '') in PeoplePage matchesSearch and the CSV export, and drop empty addresses from the 'taken' set in TeamIntake.
- PeoplePage: next to 'Kişi davet et' add the button 'Kasa personeli ekle'. Show it when the POS module is on and the user has MEMBER_MANAGE and POS_MANAGE. Helper text in the header: 'E-postası olmayan garson ve kasiyeri ad ve PIN ile ekleyin.'
- TillStaffDialog fields: 'Ad soyad', 'Rol' (allowed roles selectable; blocked roles disabled with the reason), 'Şubeler' (if there is one branch it is already chosen), 'İşe giriş tarihi (isteğe bağlı)', and PIN with two choices: 'PIN'i sistem üretsin' (default) and 'PIN'i ben yazayım'. The PIN field is hidden text, as in the existing PinDialog.
- Texts for blocked roles: NO_SELL 'Bu rolde satış izni yok.'; NOT_TILL_PERMISSION 'Bu rolde kasada kullanılmayan izinler var: {izinler}.'; ABOVE_YOUR_RIGHTS 'Bu rol sizin yetkinizden geniş.' If no role is allowed: 'Kasa personeline uygun rol yok. Roller sayfasında satış izni olan bir şube rolü oluşturun.'
- Same-name warning inside the dialog, from the member list already loaded; it does not block. Active person: '{ad} adlı bir kişi zaten var. Aynı kişiyse yeniden eklemeyin.' Departed person: '{ad} ayrılanlar listesinde. Aynı kişiyse kartından yeniden işe alın; geçmişi korunur.' with a link to the card.
- Save: make the id when the dialog opens. On a network error keep the dialog open and resend the same id. On POS_PIN_TAKEN keep all fields and clear only the PIN. On POS_PIN_TRY_LIMIT switch to 'PIN'i sistem üretsin'.
- Result step: '{ad} eklendi. Kasada adını seçip bu PIN ile girebilir.' Show a generated PIN in large digits with 'Kopyala' and the note 'Bu PIN bir daha gösterilmez. Kişiye kendiniz söyleyin.' With replayed:true say 'Kişi daha önce kaydedilmiş. PIN'i göremediyseniz kartından yenileyin.' Buttons: 'Bir kişi daha ekle', 'Tamam'. Do not store the PIN in the query cache or browser storage.
- List and card: where the e-mail is empty show the badge 'Kasa personeli' and the text 'Panel girişi yok'. Add a list filter 'Kasa personeli'.
- AccountTab for TILL: add the section 'Panel girişi' with the text 'Bu kişi yalnız kasada PIN ile çalışır.' and the button 'Panel üyesi yap'. Hide the ownership transfer. MemberDialog for TILL: show a name field, only branches in the unit picker, only allowed roles, and the switch labels 'Etkin: kasaya girebilir' and 'Pasif: kasaya giremez'.
- PosPinSection: add 'PIN'i sistem üretsin' to renew, with the same one-time display. For TILL people hide links to panel pages such as 'PIN'im sayfası'.
- Panel üyesi yap dialog: fields 'E-posta' and 'Rol'. Text: 'Kişi daveti kabul edince panele de girebilir. Satışları, mesaisi, ücreti ve PIN'i aynı kalır.' After sending, reuse the invitation link view. The pending list shows '{ad}: panel üyeliği bekliyor'.
- Departure dialog: load departure-check and show what is open: 'Açık kasası var: {kasa}. Önce kasayı sayıp kapatın.', '{n} açık adisyonu var. Başka personele verin.', 'Mesai çıkışı yapılmamış.', and always 'Kasa çevrimdışıysa önce bağlanıp eşitleyin; bekleyen işlemler ayrılıştan sonra reddedilebilir.' Then: 'Kaydedince PIN'i silinir ve kasadan hemen düşer.'
- Rehire success message: 'Kişi yeniden etkin. Kasada çalışması için yeni PIN verin.' with the PIN button.
- Remove dialog: on TILL_STAFF_HAS_HISTORY show the server message and the button 'İşten ayrılışı kaydet'.
- Till, after login with pinChangeSuggested: dialog 'Kendi PIN'inizi belirleyin' with 'Şimdiki PIN', 'Yeni PIN', 'Yeni PIN (tekrar)' and the buttons 'Değiştir' and 'Sonra'. It must never cover an open payment, and 'Sonra' asks again only at the next login. Also add 'PIN'imi değiştir' to the till tools menu. Replace the stored session token and the offline PIN record with the new answer.
- Till attendance in TerminalTools: from work.me show 'Mesaiyi başlat', or 'Mesaiyi bitir' with 'Molaya çık' / 'Moladan dön'. On CONFIRM_REQUIRED show the server message with 'Onayla' and 'Vazgeç'; for LATE_OUT add the checkbox 'Fazla mesai olarak bildir'. On EARLY_OUT and LATE_OUT nothing is saved until the person confirms. Disable these buttons while offline: 'Mesai için internet gerekli.'
- Setup wizard TeamIntake: a row without e-mail may be added as 'Kasa personeli' with the same POST /members/till call; show each generated PIN once in the result list.
- Erase in the card of a departed TILL person: 'Kişisel bilgileri sil'. Text: 'Adı, özlük bilgileri, belgeleri ve fotoğrafı silinir. Satış, mesai ve ödeme tutarları kalır. Eski fişlerdeki ad değişmez. Geri alınamaz. Ödenmemiş alacağı varsa önce ödeyin.' The user types the person's name to confirm.
- All dialogs work on a phone, with 44-48 px buttons, numeric keyboard for the PIN and an aria-live message for errors. New texts go through t() with the other languages.

## Testler

- New e2e file till-staff.e2e-spec.ts: create without e-mail, the person appears in GET /pos/terminal, logs in with the PIN, opens a ticket and takes a cash payment; ticket, sale and audit carry the person's name and membershipId.
- The same id sent twice, also in parallel, gives one person and one PIN row; the second answer has replayed:true and pin:null. The same id with another name gives TILL_STAFF_ID_USED. The id of another account's membership also gives 409 and reveals nothing.
- Panel access: login and password reset with an empty or invented address do nothing for the person, no user_sessions row appears, and the database check refuses a till-only user with a real password hash, phone or verified e-mail.
- Ceiling: after creation add POS_APPROVE and POS_MANAGE to the role, and add a GRANT exception directly in the database. The person is still not in the approver list, verifyPin answers POS_APPROVER_INVALID and access.has is false. After conversion the same role gives those rights.
- Unit test of tillRoleProblem against every role template: 'Personel' passes; 'Vardiya Sorumlusu', 'Şube Müdürü' and 'Hesap Sahibi' do not. A new permission in PERMISSIONS stays outside the till list by default.
- Branch scope: a business unit is refused; login on another branch's terminal is refused; a branch manager cannot add to a branch they do not cover; account A cannot see, change or convert account B's person.
- PIN uniqueness: a taken PIN gives POS_PIN_TAKEN without a name; the same PIN is allowed in another branch without shared sellers; two parallel requests with the same PIN give exactly one success. The third match locks manual choice and generation still works. pos.pin_taken audit rows exist and hold no PIN.
- Update pos-d1a.e2e-spec.ts:116-121: make the duplicate PIN by copying the hash in the database, because the API now refuses it. Keep the POS_PIN_AMBIGUOUS expectation. Search the other suites for two people with the same PIN in one branch.
- Lockout: 10 parallel wrong PINs lock the person after 5 counted tries, for login, approval PIN and my-pin.
- Departure: the next till request gives 401 POS_SESSION_REQUIRED, the PIN row is gone, history and pay rows stay; after rehire the old PIN does not work. The same for a PANEL person. Departure-check lists drawer, tickets and attendance.
- Delete: a person without history is removed together with the User row; a person with one attendance row or one sale gives TILL_STAFF_HAS_HISTORY and nothing is deleted.
- Attendance at the till: in, break, out, early and late confirmation, a branch with a location circle, a forgotten clock-out, and a session on a terminal of another branch. The timesheet and payroll totals equal the same day entered through the phone QR.
- my-pin: wrong current PIN counts down, the new session works, the old one gives 401 and pinChangeSuggested becomes false.
- Conversion with a new user and with an existing user of another account: the membership id, sales, pay rate, attendance and PIN stay; old audit rows still show the name; one person cannot end up with two memberships; departure before accept makes the link invalid; a new invitation cancels the old one.
- Account purge deletes the till-only users, including the row kept after a conversion. erase and deleteMe also clean the name kept under previousUserId. rls-coverage stays green.
- Web: PeoplePage renders, searches, sorts and exports with email ''. TillStaffDialog keeps the fields after an error, resends the same id, shows the PIN once and removes it from the page on close. A manager without ROLE_VIEW can use the form.
- Update existing suites: personnel, member-profile, report-delivery, privacy, team-intake, announcements and ack-documents, each with one till-only person in the account.

## Riskler

- Rollback: going back before slice 1 after a till-only person exists breaks the people lists of that account. The release note must say so.
- Pending offline work: operations relayed after the person has left are refused; cash payments are held as a cash difference. This exists today for every leaver. The design warns the manager but does not change the relay rule.
- PIN strength: with 100 people in a branch, a random 4-digit PIN hits someone in about 1 of 100 tries, and a terminal allows 10 tries per 15 minutes without a name. That is why generated PINs have 6 digits. Existing short PINs stay weak in crowded branches.
- The answer 'PIN kullanılamıyor' tells the caller that someone in the branch has that PIN. The limit of 3 per day and the audit row reduce this but do not remove it.
- The manager knows a PIN they set until the person changes it, and could sell under that name. The change prompt is only a suggestion, so opening time is not blocked; pos.pin_set stays in the audit.
- PIN comparison costs one slow hash per person in the branch, by design. At the 100-person limit, setting a PIN may take a second or more; I did not measure it. The lock is per account, so parallel PIN changes wait for each other.
- PIN uniqueness also applies to existing PIN endpoints, so test suites or customer habits that give one PIN to several people in a branch will now get 409.
- Two User rows remain after a conversion to an already existing user. A report that groups by user id instead of membership id would show the person twice; the POS records I read use membershipId.
- Names printed on old tickets, receipts and approvals are copies and stay after erase. The user text says this plainly; the retention wording should be checked by whoever is responsible for KVKK.
- The person cannot see their own shifts, payslips, announcements or document approvals, because these need a sign-in. Documents that need a signature must be signed on paper until the person becomes a panel member.
- A person who works but does not sell, such as a dishwasher, is outside this design: till login requires POS_SELL.

## Veri geçişi

No new table, so no new tenant_isolation policy. invitations and pos_staff_pins already carry account_id under forced row level security. users stays the deliberate global exception listed in rls-coverage.e2e-spec.ts.

One additive migration in slice 1:
1. users: ALTER COLUMN email DROP NOT NULL. The unique index stays; PostgreSQL allows several nulls.
2. users: ADD till_account_id uuid NULL REFERENCES accounts(id) ON DELETE CASCADE, with an index. Account purge then also removes these people.
3. users: CHECK ((email IS NULL) = (till_account_id IS NOT NULL)).
4. users: CHECK (till_account_id IS NULL OR (password_hash = '!' AND phone IS NULL AND email_verified_at IS NULL)). verifyPassword already answers false for the value '!'.
5. pos_staff_pins: ADD temporary boolean NOT NULL DEFAULT false. Existing PINs are not asked to change.
6. invitations: ADD membership_id uuid NULL with foreign key (account_id, membership_id) to memberships(account_id, id) ON DELETE CASCADE; ADD previous_user_id uuid NULL; ADD an index on membership_id; ADD a partial unique index on membership_id WHERE accepted_at IS NULL AND revoked_at IS NULL, so one waiting invitation per person.
7. AttendanceMethod: ADD VALUE 'TERMINAL', in its own migration file and written only from slice 5.

There is no data backfill; existing users keep their e-mail and get till_account_id null.

Release order: slice 1 must run on every API instance before slice 3 creates the first person without e-mail. The older Prisma client treats email as required and fails when it reads a null; the same holds for the new enum value. After the first till-only person exists, do not roll the API back to a version before slice 1. Rolling slice 3 or later back to slice 1 or 2 is safe for data. Those versions do not have the permission ceiling, so make till-only people passive first if the rollback will last.
