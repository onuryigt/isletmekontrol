# Kesintide satış işlemleri

Taslak sözleşme. "Denetim düzeltmeleri" bölümü altındaki metne göre önceliklidir.

ÖNERİ: İnternet yokken indirim, ikram, kalem iptali ve zayi hem ana kasa üzerinden hem ana kasasız açılabilir. Masa taşıma ana kasayla (ya da şubede tek satış terminali varsa) açılabilir. Eşit bölme, ayrı ayrı nakit tutar olarak açılabilir. Mutfak ekranı tam çalışamaz: esas olan kâğıt fiştir; ekran son bilinen hali uyarıyla gösterir.

TEMEL FİKİR: Sunucu çevrimdışı işlem için hiçbir yetkiyi, limiti ya da onay kuralını gevşetmez. Cihaz aynı kuralı kendinde önceden hesaplar, işlemi ekrandaki kesin tutarla (`offlineAmount`) kuyruğa yazar; sunucu dönüşte kendi tutarını hesaplar ve ancak tutarlar aynıysa uygular. `offline: true` bir istemci beyanıdır, hiçbir zaman onay yerine geçmez.

ONAY: Yönetici o cihaza internet varken PIN ile girdiyse cihazda PIN'le şifreli bir onay anahtarı durur. Kesintide yönetici PIN'ini girer, anahtar yalnız o işlemi, kişiyi ve tutarı imzalar. PIN ve açık anahtar kuyruğa yazılmaz. Sunucu imzayı, yöneticinin güncel yetkisini ve tutarı yeniden denetler.

PARA: Sunucunun reddettiği indirim kendiliğinden uygulanmaz ve arkasındaki nakit silinmez. Kasiyer 'Şimdi onayla', 'Güncel tutarla uygula' ya da 'Vazgeç' der; vazgeçilirse nakit mevcut 'Alınan nakdi bu adisyona işle' akışıyla işlenir ve kalan adisyonda açık görünür.

ÖNCE DÜZELTİLECEK ÜÇ MEVCUT AÇIK (koddan okundu, çalıştırılarak denenmedi): (1) Ana kasa yayını indirimsiz brüt toplamı taşır; indirimli ya da ikramlı adisyonda ikinci kasa müşteriden fazla para isteyebilir. (2) Kesintide işlem menüsü bugün açık görünür, PIN ister ama istek internete gittiği için sonuçlanamaz. (3) Kesintide mutfağa basılmış ürün sebepsiz ve izsiz çıkarılabilir.

Yeni tablo ve veritabanı göçü gerekmez. Bu haliyle Simpra'nın yardımında kesintide çalışmadığı yazılan adımların bir kısmı onaylı ve izli çalışır. Kardo'nun bulut kipinde kesintide satış, depodaki karşılaştırma belgesine göre durur.

## Denetim düzeltmeleri

- **high:** Gap 1 is a money bug in today's code, not only preparation for new features. On the local hub, the total and remaining amount are the sum of line prices before discount and treat, without service charge. Offline, a customer with a discount is asked for too much and a customer with a service charge for too little. The stale-payment check compares against the same wrong total. **Yapılacak:** Ship slice 1 first and alone, and state both directions in it. Include the service charge. Tests: item discount, ticket discount, treat, service charge and a partly paid check. Until net amounts are known, the hub must refuse the payment rather than guess.
- **high:** The offline approval key is weaker than the design suggests. A 4 to 6 digit PIN protects a key valid for 7 days, and it can be guessed without limit from a copy of the device's files. The on-device lock does not stop that. An approver is also exempt from role limits, so this key is worth more than a normal offline login. **Yapılacak:** Postpone slice 7 until after a real branch trial. If built: separate setting, off by default, about 24 hours of life, only for terminals the manager names, an amount ceiling checked again on the server, and a list of offline approvals for the manager to review.
- **medium:** Ten slices together are too large for one delivery, and old hub devices need care. The hub protocol rejects unknown fields, so a new field sent to an older main till fails the whole request. **Yapılacak:** Do slices 1 to 3 now and 4 to 5 next, then try them in a real branch before deciding on 6 to 10. Send new fields and commands only after the main till announces a version that supports them. Test old till with new main till and the reverse.

## Kurallar

- 1. Çevrimdışı işlemler ayarla açılır: 'Kesintide indirim, ikram ve iptal' (`offline.allowOps`). Varsayılan kapalıdır.
- 2. İnternet yokken de yetki, rol limiti, şube onay kuralı ve role kapalı indirim aynen geçerlidir. Cihaz sorar, son kararı sunucu verir.
- 3. Cihaz, işlemi yapan kişinin bu cihazda son 24 saat içinde aldığı işlem ayarını kullanır. Kişinin kendi kaydı yoksa ya da eskiyse düğmeler kapalıdır; başka kişinin kaydı kullanılmaz.
- 4. Günlük limitte sayı = sunucudan alınan bugünkü kullanım + bu cihazda kuyrukta bekleyen işlemler. İki cihaz birlikte limiti aşarsa sunucu dönüşte onay ister.
- 5. Her indirim, ikram, iptal ve zayi ekranda görünen tutarla kuyruğa yazılır. Sunucunun bulduğu tutar farklıysa işlem uygulanmaz, kasiyere sorulur.
- 6. ANA KASA VAR (ikinci kasa ona ulaşıyor ya da işlem ana kasanın kendisinde): indirim, ikram, kalem iptali, zayi, boş masaya taşıma ve eşit bölme açıktır. Bütün kasalar aynı net tutarı görür.
- 7. ANA KASA YOK ya da ona ulaşılamıyor: indirim, ikram, kalem iptali, zayi ve eşit bölme açıktır. Ekran şunu söyler: 'Bu değişiklik öbür kasalarda görünmez. Hesabı bu kasadan alın.' Masa taşıma yalnız şubede tek satış terminali varsa açıktır.
- 8. Eşit bölme cihazda hesaplanır. Her pay ayrı nakit ödemedir. 100,00 TL üç kişiye 33,33 + 33,33 + 33,34 olur; kuruş farkı son paydadır.
- 9. Adisyonda alınmış, bekleyen ya da kuyrukta duran bir ödeme varsa kesintide indirim, ikram, iptal ve zayi yapılamaz.
- 10. Adisyonda kampanya, kupon ya da sadakat varsa kesintide elle indirim yapılamaz. Tanımlı indirim listesinde olmayan (cihazın bilmediği) indirim seçilemez.
- 11. Mutfağa gitmiş ürün sebepsiz çıkarılamaz. Kesintide kasadan basılmış ürün de gitmiş sayılır; çıkarmak iptal ya da zayi ister. Çevrimdışı işlemler kapalıysa 'Bu ürün mutfağa basıldı. İptali internet gelince yapılır.' denir.
- 12. Kesintide iptal edilen ürün mutfağa basılmışsa iptal fişi basılır. Basılamazsa kasiyere 'İptal fişi basılamadı. Mutfağa sözlü haber verin.' denir.
- 13. Çevrimdışı onayı yalnız o cihaza son 7 gün içinde internet varken PIN ile girmiş, onay yetkisi ve işlemin yetkisi olan başka bir kişi verebilir. Kişi kendi işlemini onaylayamaz.
- 14. Bir onay tek işlem, tek kişi ve tek tutar içindir. 5 hatalı PIN'de o kişinin çevrimdışı onayı bu cihazda 15 dakika kilitlenir. Yöneticinin PIN'i ya da yetkisi değiştiyse dönüşte onay geçersiz sayılır ve yeniden istenir.
- 15. Uygun onaycı yoksa işlem yapılmaz: 'Bu cihazda çevrimdışı onay verebilecek yönetici yok. Yönetici, internet varken bu cihaza bir kez PIN ile girmeli.'
- 16. Dönüşte sunucu işlemi kabul etmezse seçenekler: 'Şimdi onayla', 'Güncel tutarla uygula' (yalnız tutar değiştiyse), 'Vazgeç'. Karar verilene kadar o adisyonun nakdi kuyrukta görünür kalır.
- 17. 'Vazgeç' denirse yalnız indirim ya da iptal düşer, alınan nakit düşmez. Nakit mevcut 'Alınan nakdi bu adisyona işle' seçeneğiyle işlenir; kalan varsa adisyon açık kalır.
- 18. Masa taşıma dönüşte dolu masaya denk gelirse taşıma kendiliğinden iptal olur, adisyon eski masasında kalır ve günlüğe yazılır. Masa taşıma ödemeyi hiçbir zaman bekletmez.
- 19. Henüz gönderilmemiş, ana kasaya iletilmemiş ve arkasında başka işlem olmayan çevrimdışı indirim, ikram ya da iptal aynı cihazda geri alınabilir. İletilmişse geri alma internet ister.
- 20. Mutfak ekranı kesintide 'İnternet yok. Yeni siparişler bu ekrana düşmez, mutfak fişini izleyin. Son güncelleme 14:32' der. Kartlar okunur kalır, 'Hazır' düğmeleri kapalıdır.
- 21. KESİNTİDE KAPALI KALANLAR: adisyon iptali, masa birleştirme, ürün taşıma, kalem ve kişi bazlı bölme, fiyat değiştirme, servis ücreti değiştirme, kampanya ve kupon, ikramı ya da sunucudaki indirimi kaldırma, iade, ödeme silme ve düzeltme, adisyonu yeniden açma, cari, sadakat ve entegre kart ödemesi, kasa açma kapama, gün sonu, e-belge, uzaktan onay.
- 22. Kapalı kalma nedeni: bu işlemler ya iki adisyonu birden, ya kapanmış parayı, ya da banka, vergi veya platform kaydını değiştirir. Tek cihazın bilgisiyle doğru yapılamaz.

## Uçlar

### PUT /pos/settings

- **İstek:** Mevcut uç; `offline` nesnesine bir alan eklenir. Örnek: {"businessId":"6f0c…","offline":{"enabled":true,"maxMinutes":240,"allowCash":true,"cardLater":false,"kitchenOnSync":"ASK","allowOps":true}}. `allowOps`: boolean, isteğe bağlı.
- **Yanıt:** Mevcut yanıt; `offline.allowOps` da döner. Terminal ayarındaki `settings.offline` aynı alanı taşır.
- **Hatalar:** 400 doğrulama: 'Kesintide indirim, ikram ve iptal açık/kapalı olmalı.' Diğer hatalar bugünkü gibi.
- **Yetki:** POS_MANAGE (bugünkü denetim aynen)
- **Uyumluluk:** Eski sunucu bilmediği alanı 400 ile reddeder (forbidNonWhitelisted). Panel alanı yalnız GET yanıtında `offline.allowOps` varsa gösterir ve gönderir. Alan yoksa ekran `false` sayar.

### GET /pos/terminal/ops

- **İstek:** Değişmez. Başlıklar: Authorization: Bearer ipt_…, X-Pos-Session: pss_…
- **Yanıt:** Mevcut yanıta iki alan eklenir: {"usage":{"day":"2026-12-21","treatAmount":15000,"voidCount":2,"voidAmount":8500},"offlineOps":{"allowed":true,"soleTerminal":false}}. Tutarlar kuruş. `usage`: bu kişinin şube saatine göre bugünkü kullanımı, gate() ile aynı sayım. `soleTerminal`: şubede kaldırılmamış, satış yapabilen tek terminal bu mu. `discounts[].maxAmount`, `discounts[].restricted`, `rules`, `limit`, `can`, `local` bugünkü gibi kalır.
- **Hatalar:** Bugünkü 401 POS_TERMINAL_NOT_PAIRED, 401 POS_SESSION_REQUIRED, 403 POS_NOT_ALLOWED.
- **Yetki:** Terminal cihaz anahtarı + personel oturumu (POS_SELL)
- **Uyumluluk:** Eklemeli. `offlineOps` yoksa (eski sunucu) ekran çevrimdışı işlemleri kapalı tutar. Ekran kopyayı kişiye göre saklar: `ops:<membershipId>`.

### POST /pos/session ve POST /pos/session/pin

- **İstek:** Değişmez: {"membershipId":"…","pin":"4826"} ya da {"pin":"4826"}
- **Yanıt:** Mevcut yanıta, kişide bu şubede POS_APPROVE varsa ve `offline.allowOps` açıksa eklenir: "offlineApproval":{"key":"<43 karakter base64url, 32 bayt>","issuedAt":"2026-12-21T09:00:00.000Z","expiresAt":"2026-12-28T09:00:00.000Z"}. Aksi halde alan hiç yoktur. Telefondan QR ile girişte (pinProof=false) verilmez.
- **Hatalar:** Yeni hata yok.
- **Yetki:** Terminal cihaz anahtarı + doğru PIN
- **Uyumluluk:** Eklemeli. Eski ekran alanı yok sayar. Yeni ekran `key` değerini açık saklamaz: PIN'den türetilen AES-GCM anahtarıyla, ayrı iv ile şifreleyip PIN kaydına koyar (`approvalWrapped`, `approvalIv`, `approvalIssuedAt`, `approvalExpiresAt`). Eski PIN kayıtlarında alan yoktur, o kişi çevrimdışı onay veremez.

### POST /pos/tickets/:id/commands ve POST /pos/replay (ops[].body): DISCOUNT, TREAT, VOID_LINE, WASTE_LINE, MOVE_TABLE kesintide yapılmışsa

- **İstek:** Komutun bugünkü alanlarına iki alan eklenir: `offlineAmount` (tam sayı kuruş, 0 ya da büyük) ve isteğe bağlı `offlineApproval`. `quantity` TREAT, VOID_LINE ve WASTE_LINE'da her zaman gönderilir.
Örnek indirim: {"ops":[{"kind":"COMMAND","ticketId":"t1…","body":{"clientOpId":"a1…","version":7,"type":"DISCOUNT","discountType":"PERCENT","discountValue":1000,"reason":"Sadık müşteri","offline":true,"clientAt":"2026-12-21T12:04:10.000Z","offlineAmount":1000,"offlineApproval":{"membershipId":"m2…","issuedAt":"2026-12-21T09:00:00.000Z","at":"2026-12-21T12:04:08.000Z","amount":1000,"mac":"<43 karakter base64url>"}}}]}
Örnek ikram: {"type":"TREAT","lineId":"l1…","quantity":1,"reason":"İşletme ikramı","offlineAmount":4500,…}. Örnek taşıma: {"type":"MOVE_TABLE","tableId":"tb5…","offlineAmount":0,…}.
`mac` = base64url(HMAC-SHA256(key, metin)), dolgu yok. Metin satır sonu (\n) ile birleşir, sırayla: pos-offline-approval:v1, terminalId, clientOpId, type, isteyenin membershipId'si, onaylayanın membershipId'si, amount (ondalık yazım), issuedAt, at. Kimlikler küçük harf, tarihler gövdedeki yazımla aynı. terminalId işlemi yapan asıl cihazdır.
- **Yanıt:** Bugünkü yanıtlar: {"results":[{"opId":"a1…","status":"ok","ticket":{…}}]}. Çevrimdışı onayla uygulanan işlemin pos_approvals kaydı: method 'PIN', decidedVia 'POS_PIN_OFFLINE', requestedAt = `at`. GET ticket yanıtında `lines[].discount.maxAmount` ve `discount.maxAmount` (kuruş ya da null) eklenir.
- **Hatalar:** 409 POS_OFFLINE_AMOUNT_CHANGED: 'Tutar değişmiş: ekranda 10,00 ₺, şimdi 12,00 ₺.' details: {"expectedAmount":1000,"amount":1200,"ticket":{…}}.
403 POS_APPROVAL_REQUIRED ya da POS_NO_APPROVER: bugünkü details (action, actionLabel, summary, amount, reasons, details, approvers, requestedAt); gönderilen çevrimdışı onay geçersizse ek olarak details.offlineApproval: 'INVALID' (imza, PIN ya da yetki değişmiş), 'EXPIRED' (7 gün) ya da 'AMOUNT' (tutar onaydan farklı).
403 POS_OFFLINE_OPS_DISABLED: 'Bu işletmede kesintide indirim, ikram ve iptal kapalı.' Yalnız `offlineAmount` taşıyan işlemde ve ayar bugün kapalıysa döner.
400 POS_COMMAND_INVALID: `offline` true değilken `offlineAmount` ya da `offlineApproval` gelirse, `offlineAmount` bu beş komut dışında kullanılırsa ya da `approval` ile `offlineApproval` birlikte gelirse.
Değişmeyen kodlar: 409 TICKET_VERSION, TICKET_LOCKED, TICKET_CLOSED, TICKET_OVERPAID, LINE_PAID, TABLE_OCCUPIED, DAY_CLOSED; 400 POS_LINE_NOT_FOUND, POS_ALREADY_TREAT, POS_LINE_TREAT, POS_REASON_REQUIRED, POS_REASON_INVALID, POS_DISCOUNT_*, POS_TABLE_SAME; 422 NOTE_REQUIRED, LOYALTY_WITH_DISCOUNT.
- **Yetki:** İşlemi yapanın oturumu. İşlem yetkileri bugünkü gibi: POS_DISCOUNT, POS_TREAT, POS_VOID, POS_WASTE, POS_MOVE_TABLE; eksikse onay. Onaylayanda POS_APPROVE + işlemin yetkisi.
- **Uyumluluk:** Alanlar isteğe bağlı; çevrimiçi istemci hiçbir şey değiştirmez. Eski sunucu bilmediği alanı 400 ile reddeder, bu yüzden ekran yalnız `offlineOps.allowed === true` gördüyse bu işlemleri kuyruğa yazar. Sunucu önce, ekran sonra yayınlanır.

### POST /pos/tickets/:id/commands: dönüşte 'Şimdi onayla'

- **İstek:** Kuyruktaki işlem aynı `clientOpId` ile, güncel `version` ve yerinde PIN ile gönderilir; `offlineApproval` çıkarılır: {"clientOpId":"a1…","version":9,"type":"DISCOUNT","discountType":"PERCENT","discountValue":1000,"reason":"Sadık müşteri","offline":true,"clientAt":"2026-12-21T12:04:10.000Z","offlineAmount":1000,"approval":{"membershipId":"m2…","pin":"4826","requestedAt":"2026-12-21T14:00:00.000Z"}}. PIN bellekten gider, kuyruğa ve günlüğe yazılmaz.
- **Yanıt:** Bugünkü {"ticket":{…},"duplicate":false}. Başarılıysa kuyruk kaydı kapanır ve sıradaki nakit gönderilir.
- **Hatalar:** Bugünkü 401 POS_APPROVER_PIN_INVALID, 423 POS_PIN_LOCKED, 400 POS_APPROVER_SELF, 403 POS_APPROVER_INVALID ve 409 POS_OFFLINE_AMOUNT_CHANGED. Durum kodlarını uygulamadan önce pin-check.ts ile karşılaştırın.
- **Yetki:** İşlemi yapan ya da kuyruğu çözen kişinin değil, kaydı yapan kişinin oturumu; onaylayan ondan farklı olmalı
- **Uyumluluk:** Uç ve `approval` alanı bugün var. 'Güncel tutarla uygula' aynı isteği yeni `offlineAmount` ile gönderir; yeni tutar eski çevrimdışı onaydan farklıysa PIN yeniden istenir.

### POST /pos/hub/replay

- **İstek:** Taşınabilen komutlara DISCOUNT, TREAT, VOID_LINE, WASTE_LINE, MOVE_TABLE eklenir; bu komutlarda `offlineAmount` zorunludur. İmzalı gövde değişmez, bu yüzden ana kasada sonradan verilen PIN onayı gövdenin dışına, işlem düzeyine konur: {"sentAt":1766325600000,"ops":[{"kind":"COMMAND","ticketId":"t1…","body":{…imzalı…},"origin":{…bugünkü alanlar…},"approval":{"membershipId":"m2…","pin":"4826"}}]}.
- **Yanıt:** Bugünkü sonuç dizisi (`ok`, `duplicate`, `error`, `skipped`).
- **Hatalar:** Bugünkü HUB_NOT_HUB, HUB_SIG_INVALID, HUB_TERMINAL_REVOKED, HUB_STAFF_NOT_ALLOWED ve yukarıdaki komut hataları. Gövde içinde `approval` gelirse ya da `offlineAmount` yoksa 422 HUB_ONLINE_ONLY.
- **Yetki:** Şubenin ana kasası (cihaz anahtarı). Onaylayan, asıl işlemi yapan kişiden farklı olmalı.
- **Uyumluluk:** `ops[].approval` yalnız bu uçta kabul edilir; POST /pos/replay'de gelirse 400. `offlineAmount` ve `offlineApproval` imzaya kendiliğinden girer (zarf listesinde değiller). Bunu mevcut imza testine yeni örneklerle bağlayın.

### Yerel ağ: POST /v1/komut (ikinci kasa → ana kasa)

- **İstek:** Mevcut `entry.cmd` içinde yeni komutlar. Alan listeleri: DISCOUNT: lineId, discountId, discountType, discountValue, reason, reasonNote, offlineAmount, offlineApproval. TREAT: lineId, quantity, reason, reasonNote, offlineAmount, offlineApproval. VOID_LINE ve WASTE_LINE: TREAT alanları + localPrinted. MOVE_TABLE: tableId, offlineAmount, offlineApproval. `approval` (PIN) hiçbir komutta kabul edilmez.
- **Yanıt:** Bugünkü CommandResponse. Kabul edilince `ticket` yeni net toplamı taşır; VOID_LINE ve WASTE_LINE'da `print` iptal fişinin durumudur.
- **Hatalar:** Bugünkü ret kodları: LINE_CHANGED, TICKET_CLOSED, TABLE_BUSY (+ tableTicketId), ONLINE_ONLY, HUB_BAD_REQUEST. Yeni kod PAID: adisyonda ödeme var ya da nakit ayırması sürüyor; metin 'Bu adisyonda ödeme alındı ya da alınıyor. İndirim ve iptal internet gelince yapılır.'
- **Yetki:** Eşlenmiş cihaz, bugünkü imza ve taşıma sırrı
- **Uyumluluk:** HubStatus'a `caps: ["net1","ops1"]` eklenir. İkinci kasa bu komutları yalnız `ops1` görürse ana kasaya gönderir. `ops1` yoksa düğmeler kapalı kalır: 'Ana kasa uygulamasını güncelleyin.' Böylece indirim cihazda beklerken nakdin ana kasaya önce gitmesi olmaz. Bilinmeyen ret kodu alan istemcinin kaydı düşürmediği testle doğrulanmalı.

### Yerel ağ: GET /v1/durum (ana kasa yayını)

- **İstek:** Değişmez.
- **Yanıt:** HubTicket'e eklenir: `net` (ödenecek kesin toplam, kuruş), `discount` {type,value,maxAmount,amount,name} ya da null, `promoTotal`, `serviceCharge` {type,value,amount} ya da null, `guestCount`. HubLine'a eklenir: `net` (kuruş), `treat` true, `discount` {type,value,maxAmount,amount,name}, `promo` (kuruş). `total` artık `net` ile aynıdır. Örnek: {"id":"t1…","label":"Masa 3","version":9,"total":9000,"net":9000,"paid":0,"discount":{"type":"PERCENT","value":1000,"maxAmount":null,"amount":1000,"name":null},"promoTotal":0,"serviceCharge":null,"guestCount":2,"lines":[{"id":"l1…","name":"Kahve","quantity":2,"note":null,"sent":true,"unitPrice":5000,"total":10000,"net":10000}],"lockedBy":null}
- **Hatalar:** Yok.
- **Yetki:** Eşlenmiş cihaz
- **Uyumluluk:** Eklemeli; yayın ayrıştırıcısı fazla alanı kabul eder. Yeni ekran `net` görmediği ana kasa adisyonunda (eski ana kasa) ve adisyonu kendisi de sunucudan bilmiyorsa nakit almaz: 'Ana kasa indirimi bildirmiyor. Ana kasa uygulamasını güncelleyin ya da hesabı ana kasadan alın.' Eski ekran yeni ana kasada brüt tutar gönderirse ana kasa PAY_STALE ile reddeder; fazla para alınmaz.

### GET /pos/terminal/print/kit (denetleyici öneki kodda doğrulanmalı) ve localPrinted işareti

- **İstek:** Kit isteği değişmez. VOID_LINE ve WASTE_LINE'da `localPrinted` yeni biçimi kabul eder: '<yazıcı kimliği>:VOID:<adet×1000>'. Örnek: ["9b1c…:VOID:1000"].
- **Yanıt:** `blocks` nesnesine `void` (iptal fişi şablonu) eklenir. Sunucu işaretteki yazıcı ve adet kendi hesabıyla aynıysa iptal fişini 'kasada basıldı' yazar, yeniden basmaz.
- **Hatalar:** Biçim tutmazsa bugünkü 400 doğrulama hatası.
- **Yetki:** Terminal + personel oturumu
- **Uyumluluk:** `blocks.void` yoksa ekran iptal fişi basmaz, 'Mutfağa sözlü haber verin' der. İşaretsiz gelen iptalin fişini sunucu bugünkü gibi basar.

### GET /pos/kds/state

- **İstek:** Değişmez.
- **Yanıt:** Kesintide kasadan basılmış siparişte `orders[].offlinePrinted: true` eklenir; `ageSec` sipariş fişinin basıldığı andan sayılır. Alan yalnız doğruysa gelir.
- **Hatalar:** Yeni hata yok.
- **Yetki:** 'Mutfak ekranı' rolündeki terminalin cihaz anahtarı
- **Uyumluluk:** Eklemeli. Yeni ekran bu kartı 'Kesintide fişi basıldı' etiketiyle gösterir ve yeni sipariş sesi çalmaz. Eski ekran bugünkü gibi yeni sipariş sayar.

## Adımlar

- 1. Para düzeltmesi: ana kasa yayını net tutarı, indirimi ve ikramı taşır; ekranın fiyat hesabı sunucuyla aynı koda bağlanır. Yeni özellik açılmaz, tek başına yayınlanır.
- 2. Kayıp denetimi ve çıkmaz yol: kesintide sonuçsuz PIN penceresi kapanır; mutfağa basılmış ürün izsiz silinemez; işlem ayarı kişiye göre saklanır.
- 3. Kesintide 'Eşit böl' (yalnız ekran, tutarla nakit).
- 4. Sunucu hazırlığı: `allowOps`, `offlineAmount`, işlem gününe göre limit, `usage`, `offlineOps` ve ana kasa aktarım izinleri. Ayar kapalı olduğundan kullanıcıda değişiklik görünmez.
- 5. Onaysız yapılabilen indirim, ikram, kalem iptali ve zayi: önce ana kasasız ve ana kasanın kendisinde; dönüşte 'Şimdi onayla', 'Güncel tutarla uygula', 'Vazgeç'. İptal fişi basılamazsa sözlü haber uyarısı bu dilimdedir.
- 6. Aynı işlemler ikinci kasadan ana kasa üzerinden (`ops1`).
- 7. Çevrimdışı yönetici onayı: girişte onay anahtarı, imza, sunucu denetimi, onaycı listesi ve panelde 'Kesintide PIN' kanalı.
- 8. İptal fişinin kasadan ya da ana kasadan basılması ve çift basımın önlenmesi.
- 9. Masa taşıma: ana kasa üzerinden ve tek terminalli şubede; dolu masada kendiliğinden düşme ve 'Masasız aç'.
- 10. Mutfak ekranı: son durumun saklanması, kesinti uyarısı, dönüşte 'Kesintide fişi basıldı' etiketi. Ana kasadan canlı mutfak listesi bu işin dışındadır; gerçek şube denemesinden sonra ayrıca kararlaştırılır.
- 11. İki kasa, yazıcı ve mutfak ekranıyla 60 dakikalık gerçek şube denemesi; ardından ayarın müşterilere duyurulması.

## Sunucu işleri

- 1. apps/api/src/pos/settings.ts ve pos3.dto.ts: `allowOps` alanını ekle; DEFAULT_OFFLINE.allowOps = false; readOffline ve DTO doğrulaması.
- 2. apps/api/src/pos/offline-approval.ts (yeni, saf mantık): anahtar = HMAC-SHA256(POS_SESSION_SECRET ya da JWT_SECRET, 'pos-offline-approval:v1:' + accountId + ':' + terminalId + ':' + membershipId + ':' + pinVersion + ':' + issuedAt ms). Metin kurucu, sabit süreli karşılaştırma ve süre denetimi burada. Anahtar yeniden hesaplanabildiği için saklanmaz ve günlüğe yazılmaz.
- 3. staff.service.ts issue(): pinProof true, kişi bu şubede POS_APPROVE sahibi ve allowOps açıksa yanıta `offlineApproval` ekle.
- 4. pos.dto.ts: `offlineAmount` (IsInt, Min 0) ve `offlineApproval` (iç DTO: UUID, iki ISO tarih, IsInt amount, 43 karakter mac) ekle. LOCAL_PRINTED'e VOID biçimini ekle.
- 5. tickets.service.ts command(): `offlineApproval` geldiyse PIN doğrulamadan önce denetle. Koşullar: onaylayan isteyenden farklı; kişi etkin ve PIN'i var; issuedAt terminalin pairedAt değerinden sonra; `at` issuedAt'ten 0 ile 7 gün arası sonra; `at` ile `clientAt` arası en çok 10 dakika; mac doğru. Geçerliyse MemberAccess'i `decidedVia: 'POS_PIN_OFFLINE'` bilgisiyle gate()'e ver. Geçersizse onaysız devam et ve gate() hatasına details.offlineApproval nedenini ekle.
- 6. ticket-ops.ts gate(): onaycı çevrimdışı onaydan geldiyse i.amount ile onay tutarı eşit olmalı; değilse POS_APPROVAL_REQUIRED + offlineApproval 'AMOUNT'. Onaylayanın yetkisi, rolü ve şube kapsamı bugünkü denetimle yeniden bakılır.
- 7. ticket-ops.ts discount, treat, voidLine, moveTable: `offlineAmount` varsa hesaplanan tutarla karşılaştır; farklıysa hiçbir satırı yazmadan 409 POS_OFFLINE_AMOUNT_CHANGED. Kontrol gate()'ten ve splitLine'dan önce yapılmalı; bugün treat içinde bölme sırası buna göre doğrulanmalı.
- 8. gate() günlük sayımı: işlem anı = offlineCloseAt(clientTime(dto.clientAt), now, adisyonun açılışı); günün başı bu andan bulunur. Olaylar `offline` ise clientAt'e, değilse createdAt'e göre o günün içinde sayılır. Geriye alma en çok 12 saattir, cihaz saatiyle oynayarak limit yenilenemez.
- 9. ops-admin.service.ts terminalOps: `usage` ve `offlineOps` ekle; sayımı gate() ile aynı işleve bağla, ikinci bir sorgu yazma.
- 10. hub.service.ts: RELAYABLE_COMMANDS'a beş komutu ekle; bu komutlarda offlineAmount zorunlu, gövdede approval yasak. offline.dto.ts ReplayOpDto'ya `approval?: ApprovalPinDto` ekle; yalnız hub ucunda, imza doğrulandıktan sonra komuta aktar.
- 11. ticketView: adisyon ve kalem indiriminde `maxAmount` döndür. Alan bugün veritabanında var (discountMaxAmount).
- 12. print-terminal.service.ts: kit.blocks.void ekle. kitchen.service.ts flushPrints: VOID ve WASTE etiketinde yerel işaret + adet eşleşirse printedLocally.
- 13. kitchen.service.ts: çevrimdışı ve KITCHEN işaretiyle gelen SEND'de sipariş anını clientAt'ten (en çok 12 saat geriye) yaz; kds.service.ts `offlinePrinted` değerini SEND olayının offline bilgisinden türetsin. Türetilemezse bu alanı sonraki işe bırak, yeni sütun açma.
- 14. Kapalı komutlar listesi değişmez: PRICE_OVERRIDE, SERVICE_CHARGE, CANCEL_TICKET, MERGE, MOVE_LINES, UNTREAT, REMOVE_DISCOUNT, geri almalar ve onaylı PAY hub'dan geçmez.
- 15. docs/pos-cevrimdisi.md: §8 tablosu, §23 komut listesi ve §24.3 yeni kurallara göre güncellenir.

## Ekran işleri

- 1. Ortak hesap: apps/web/scripts/sync-print-render.mjs düzenini genişleterek pricing.ts, money.ts ve ops-policy.ts'in saf kısmını satış ekranına birebir kopyala; eşitlik testini ekle. ticketModel.ts retotal() bu priceTicket'ı kullansın. Kalemi tek satır olarak displayTotal ile ver; toplam ve indirim sunucuyla kuruşu kuruşuna aynı olur.
- 2. offline/hub/adapt.ts: hubView ve fromHubTicket net toplam, ikram, kalem ve adisyon indirimi, promosyon ve servis ücretini taşısın. server.ts payStale `net` kullansın. `net` yoksa kuraldaki uyarıyla nakdi kapat.
- 3. useTicketOps.tsx: `localOnly` yolunu ve kesintide api.command çağrısını kaldır. Kesintide düğme ancak çevrimdışı kurallar izin veriyorsa açık olsun. ApprovalDialog'daki 'yerel sunucuya erişim gerekir' metnini kaldır.
- 4. opsHooks.ts: kopyayı `ops:<membershipId>` anahtarında, kayıt anıyla sakla. TerminalApp.tsx:101 de bu anahtarı okusun. Eski ortak 'ops' kaydını kullanma.
- 5. ticketModel.ts applyOptimistic: SEND ile basılan kalemler `sent: true` olsun; DISCOUNT, TREAT, VOID_LINE, WASTE_LINE ve MOVE_TABLE ekranda uygulansın. Kısmi ikramda ayrılan adet `tmp-<opId>` kimliğiyle görünür ve gönderilene kadar yeniden değiştirilemez.
- 6. sync.ts cancelQueuedAdd: kalem mutfağa basılmışsa (SEND kaydı ya da basım işareti varsa) eklemeyi silme. İptal ya da zayi penceresini aç; çevrimdışı işlemler kapalıysa 'Bu ürün mutfağa basıldı. İptali internet gelince yapılır.' de.
- 7. offline/opsRules.ts (yeni): kapalıysa nedenini döndüren tek işlev. Sıra: ayar, kişinin 24 saatlik kaydı, ödeme var mı, kampanya ya da sadakat var mı, ana kasa `ops1` destekliyor mu, taşımada tek terminal mi, sonra kopya decide().
- 8. offlinePin.ts: onay anahtarını şifreli sakla ve `signOfflineApproval()` ekle. Aynı deneme sayacını ve kilidi kullansın; anahtar imzadan sonra bellekten bırakılsın. IndexedDB kaydı eski sürümle okunabilir kalsın.
- 9. ApprovalDialog: kesintide yalnız bu cihazda geçerli anahtarı olan onaycıları göster. Liste boşsa 'Bu cihazda çevrimdışı onay verebilecek yönetici yok. Yönetici, internet varken bu cihaza bir kez PIN ile girmeli.' yaz. ConnectionPanel'e 'Çevrimdışı onay verebilecekler: Ayşe K. (28 Aralık'a kadar)' satırını ekle.
- 10. İşlem onay yazısı: ana kasa üzerinden 'İndirim uygulandı. Bütün kasalarda görünür.'; ana kasasız 'İndirim bu cihazda kuyrukta. Öbür kasalarda görünmez; hesabı bu kasadan alın.'
- 11. rebase.ts: beş komutu kuyruğa alınabilir yap. TREAT, VOID_LINE, WASTE_LINE ve kalem DISCOUNT kalem komutu sayılsın. Yeni seçenekler: approve_now 'Şimdi onayla', apply_current_amount 'Güncel tutarla uygula', discard 'Vazgeç'. discard ipucu: 'Bu işlem uygulanmaz. Alınan nakit silinmez.'
- 12. rebase.ts MOVE_TABLE: TICKET_VERSION, geçici hata ve oturum dışındaki her rette kaydı kendiliğinden düşür, günlüğe yaz ve göster: 'Masa 5 dolu. Adisyon #12 Masa 3'te kaldı; gerekirse yeniden taşıyın.' Arkadaki işlemler sürsün.
- 13. Masa açılışında TABLE_OCCUPIED çakışmasına 'Masasız aç' (open_without_table) seçeneğini ekle; bu cihazın kendi kaydında çalışsın. Böylece düşen taşıma yüzünden yeni müşterinin hesabı eskisine eklenmek zorunda kalmaz.
- 14. usePayments.tsx: kesintide 'Eşit böl' kişi sayısını sorar ve kalan tutarı paylara ayırır. Her pay mode AMOUNT, amount ve expectedRemaining ile ayrı PAY olur; splitLabel gönderilmez. Sıradaki pay her ödemeden sonra kalan / kalan kişi olarak yeniden hesaplanır.
- 15. localPrint.ts: iptal fişini `blocks.void` ile bas; ana kasa yolunda basılamazsa ana kasanın kitchen geri çağrısı iptal fişini de bassın. İkisi de olmazsa kuraldaki uyarıyı göster.
- 16. KdsPage ve useKitchen: son yanıtı cihazda sakla, açılışta kesinti varsa onu göster, son güncelleme saatini yaz, 'Hazır' düğmelerini kapat. `offlinePrinted` kartında ses çalma.
- 17. PosSettingsPage OfflineCard: anahtar metni 'Kesintide indirim, ikram ve iptal'; açıklaması 'Yetki, limit ve onay kuralları aynen geçerlidir. Yönetici, onay vereceği kasaya haftada en az bir kez internet varken PIN ile girmelidir.'

## Testler

- API pos-offline-ops.e2e (yeni): yetkili kişinin çevrimdışı %10 indirimi + 90,00 TL nakdi aynı pakette uygulanır, adisyon kapanır, kasa farkı oluşmaz. Aynı paket ikinci kez gönderilince ikisi de 'duplicate' olur, tutar değişmez.
- API: limit aşan indirim onaysız gelirse 403 POS_APPROVAL_REQUIRED, arkasındaki PAY 'skipped'; adisyonda ne indirim ne ödeme vardır. PIN ile aynı clientOpId gönderilince indirim, sonra PAY uygulanır.
- API: `offline: true` tek başına hiçbir onay kuralını atlatmaz (beş komutun her biri için).
- API: geçerli mac ile uygulanır ve pos_approvals kaydı 'POS_PIN_OFFLINE' olur. Değiştirilmiş tutar, tür, clientOpId, isteyen, terminal ya da issuedAt; değişmiş PIN; alınmış POS_APPROVE yetkisi; pasif kişi; 7 günü geçmiş anahtar; kendi kendine onay ayrı ayrı reddedilir.
- API: offlineAmount 1000 iken sunucu tutarı 1200 ise 409 POS_OFFLINE_AMOUNT_CHANGED; kalem bölünmez, sürüm artmaz, olay yazılmaz. Birleşmiş kalemde (2 + 1 çay) adet 1 ikram yalnız 1 adedi ikram eder.
- API: 23:30'da yapılıp 09:00'da gelen iptal dünün limitinden sayılır. clientAt 3 gün geri gösterilirse bugünün limiti kullanılır. İki cihazın toplamı limiti aşınca ikincisi onay ister.
- API pos-yerel-merkez.e2e: beş komut ana kasadan geçer; imzadan sonra değişen offlineAmount HUB_SIG_INVALID; gövdede approval HUB_ONLINE_ONLY; işlem düzeyindeki approval ile uygulanır; PRICE_OVERRIDE, MERGE, MOVE_LINES ve CANCEL_TICKET hâlâ HUB_ONLINE_ONLY.
- API pos-cross-account.e2e: başka hesabın ya da şubenin onaycısı ve terminali kabul edilmez; hata metni o kişinin adını vermez.
- Birim: sunucu ve ekran fiyat kopyası aynıdır. Rastgele 1.000 sepette (kalem indirimi, ikram, üst sınırlı yüzde, servis ücreti) ekran toplamı priceTicket ile kuruşu kuruşuna aynıdır.
- Web hub/adapt ve hub/server: 100,00 TL adisyonda 10,00 TL indirim ya da ikramlı kalem varken yayın 90,00 TL der; 90,00 TL nakit kabul, 100,00 TL PAY_STALE olur. Bu test bugünkü kodda önce kırmızı görülmelidir.
- Web PosTicketOps ve RemoteApproval: kesintide sonuçsuz PIN penceresi açılmaz, api.command çağrılmaz. RemoteApproval.test.tsx:58'deki `local` beklentisi yeni akışa göre güncellenir.
- Web: kesintide mutfağa basılmış kalem taslak gibi silinemez; ekleme kaydı kuyrukta kalır, iptal kaydı oluşur.
- Web: kesintide kasiyer A'dan B'ye geçince B'nin yetkileri kullanılır; B'nin kaydı yoksa düğmeler kapalıdır.
- Web: IndexedDB kuyruğu, PIN kaydı ve günlük taranır; düz PIN ve açık onay anahtarı bulunmaz. 5 hatalı PIN kilidi sayfa yenilenince sürer.
- Web: reddedilen indirimde 'Vazgeç' sonrası 90,00 TL PAY kuyrukta kalır, 'Alınan nakdi bu adisyona işle' ile işlenir ve kalan 10,00 TL görünür.
- Web: masa taşıma dolu masada kendiliğinden düşer, arkasındaki nakit uygulanır. 'Masasız aç' iki müşterinin adisyonunu ayrı tutar.
- Web: 100,00 TL üç kişi 3333 + 3333 + 3334 kuruş; arada ürün eklenirse kalan paylar yeniden hesaplanır.
- Web: `ops1` olmayan ana kasada düğmeler kapalıdır; indirim cihazda beklerken nakdin ana kasaya önce gittiği bir sıra oluşmaz.
- Gerçek şube denemesi (simpra-satis-98 açığı): iki kasa, bir mutfak yazıcısı, bir mutfak ekranı ile 60 dakikalık kesinti; indirim, onaylı ikram, iptal, taşıma ve eşit bölme yapılır. Dönüşte çekmece sayımı ile rapor aynı olmalıdır.

## Riskler

- Ana kasasız iki kasa aynı adisyonda çalışırsa ikinci kasa indirimi görmez ve tam hesabı isteyebilir. Bugün nakitte de aynı sınır var. Önlem: açık uyarı, dönüşte tutar denetimi ve kasa farkı. Bunu tam önleyen yol ana kasa kullanmaktır.
- Müşteri gittikten sonra sunucu indirimi reddedebilir (ör. limit iki cihazda birlikte aşıldı). Para kaybolmaz ama adisyon yönetici karar verene kadar açık kalır. Mevcut gün sonu kuyruk uyarısı bunu göstermelidir.
- Cihaz dosyaları çalınırsa 4-6 haneli PIN denenerek bulunabilir ve 7 gün boyunca o terminal adına onay üretilebilir. PIN kaydı bugün de aynı riski taşır. Terminali panelden kaldırmak ve yöneticinin PIN'ini değiştirmek anahtarı geçersiz kılar; ayar bu yüzden kapalı gelir.
- Otomatik kampanyalar sunucuda yeniden hesaplanır. Kesintide eklenen ürün kampanyaya girerse indirim tutarı değişebilir ve 'Tutar değişmiş' sorusu çıkar. Yanlış tutar kendiliğinden yazılmaz.
- Eski ana kasa ile yeni ekran karışık çalışırken yalnız ana kasadan bilinen adisyonda nakit geçici olarak kapanır. Bütün kasalar aynı gün güncellenmelidir.
- Kesintide iptal edilen ürünün fişi basılamazsa mutfak ürünü hazırlayabilir. Ekran uyarır ama sözlü haber kişiye bağlıdır.
- Mevcut üç açık koddan okunarak bulundu, çalıştırılarak doğrulanmadı. İlk dilimde her biri için önce bugünkü kodda kırmızı olan test yazılmalı.
- Uygulamadan önce doğrulanacak noktalar: treat ve voidLine içinde tutar hesabı ile kalem bölmenin sırası; bilinmeyen yerel ağ ret kodunda istemci davranışı; pin-check hata durum kodları; yazdırma kiti ucunun öneki; mutfak siparişinde offlinePrinted değerinin yeni sütunsuz türetilip türetilemeyeceği.
- Bu çalışma yalnız okumadır: test, derleme ya da gerçek kesinti denemesi yapılmadı.

## Veri geçişi

Veritabanı göçü ve yeni tablo gerekmez.

- `offline.allowOps` mevcut ayar JSON'unda durur; olmayan kayıt `false` okunur.
- Onay kaydı mevcut `pos_approvals` tablosuna yazılır. `decided_via` serbest metindir; göçlerde bu sütun için CHECK kısıtı bulunmadı. Yeni değer: 'POS_PIN_OFFLINE'. Panelde kanal adına 'Kesintide PIN' eklenir.
- Günlük kullanım mevcut `pos_ticket_events` sütunlarından (offline, client_at, created_at, amount) sayılır.
- Onay anahtarı sunucuda saklanmaz, yeniden hesaplanır. Oturum sırrı (POS_SESSION_SECRET ya da JWT_SECRET) değişirse bekleyen çevrimdışı onaylar geçersiz olur; işlemler silinmez, dönüşte PIN istenir.

Kullanılan tablolar mevcut olduğundan yeni satır düzeyi güvenlik kuralı yazılmaz. Uygulama sırasında yeni bir tablo gerekirse aynı göçte account_id, ENABLE ve FORCE ROW LEVEL SECURITY ile `tenant_isolation` (USING ve WITH CHECK account_id = app_current_account_id()) eklenmelidir; örnek: apps/api/prisma/migrations/20270301006800_pos_branch_hub/migration.sql.

Yayın sırası: sunucu, sonra ana kasa ve satış ekranı, en son işletme ayarı. Geri dönüş: `allowOps` kapatılır. Kuyrukta bekleyen işlemler 403 POS_OFFLINE_OPS_DISABLED ile çakışma ekranına düşer; yönetici PIN'iyle ya da ayar yeniden açılarak sonuçlanır, nakit kayıtları etkilenmez.
