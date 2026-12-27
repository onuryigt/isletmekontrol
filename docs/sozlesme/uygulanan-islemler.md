# Adisyona işlenmiş işlemler (`appliedOps`): ekran sözleşmesi

Sunucu hazır, ekran yapılmadı.

Kasa, kuyruğundaki işlemi sunucudaki adisyonun üstüne ekleyerek gösterir. Yanıtı kaybolan ya da ana kasanın taşıdığı işlem bir süre iki yerde birden durur. Bu alan ikisini kimliğinden ayırır; tutardan tahmin gerekmez.

## Alan

Kasaya dönen her tam adisyonda (`GET /pos/tickets`, `GET /pos/tickets/:id`, komut yanıtı, `POST /pos/replay` ve `POST /pos/hub/replay` sonucu, `GET /pos/ops/:clientOpId`):

```json
"appliedOps": ["<clientOpId>", "<clientOpId>"]
```

- Değerler **her zaman küçük harftir**. Cihaz kendi `opId` değerini karşılaştırmadan önce küçük harfe çevirir (`POST /pos/replay` sonucundaki `opId` gönderildiği harfle döner).
- Reddedilen kart ve silinen ödemenin kimliği de listededir: işlem sunucuya girmiştir, tahsil edilip edilmediğini `payments[].status` söyler.
- Bu yanıttaki `version` hâline girmiş kasa işlemlerinin `clientOpId` değerleri, işlendiği sırayla ve birer kez. Açılış, kalem ve ödeme dahil bütün komut türleri.
- Doğrudan, cihazın kendi kuyruğundan ya da ana kasa üzerinden gelmesi fark etmez.
- "Alınmadı" diye kapatılan ödemenin kimliği listede yoktur (aşağıda).
- Kimliği olmayan işlemler (panel, QR, dış sipariş) listede yoktur.
- Adisyon birleştirilince ya da kalem taşınınca kimlik, işlemin gönderildiği adisyonda kalır.

## Ekran kuralı

1. Kuyruktaki kaydın `opId` değeri `appliedOps` içindeyse o kayıt görünüme **bir daha eklenmez**: ne kalemi ne ödemesi. Etkisi zaten `lines`, `payments` ve toplamlardadır.
2. Karşılaştırma, tabanda kullanılan adisyon yanıtının kendi listesiyle yapılır. Başka andaki listeyle yapılmaz.
3. Listede olmaması "uygulanmadı" kanıtı **değildir**: yanıt eski olabilir. Ödemeyi yeniden almadan önce yine `GET /pos/ops/:clientOpId` sorulur.
4. Alan hiç yoksa sunucu eskidir; bugünkü davranış sürer. `appliedOps: []` ile karıştırılmaz.
5. Ana kasa, yayınladığı adisyona tabanının listesini de koyar. İkinci kasa kendi `relayed` kayıtlarını bununla düşer.

## Kasa farkına yazılan nakit

Ana kasadan geçen nakdin **tamamı** kasa farkına yazıldıysa (`held.applied = 0`) ödeme adisyona girmemiştir ve `appliedOps` içinde yoktur. İşlem yine de sonuçlanmıştır: ana kasa sonucu ikinci kasaya bildirir, ikinci kasa kaydı ödenen tutara eklemeyi bırakır ve "iade/kontrol gerekli" uyarısını gösterir. Bildirim ulaşmadıysa `GET /pos/ops/:clientOpId` aynı bilgiyi verir: `applied: false`, `cashDiff` dolu. Bir kısmı işlendiyse kimlik listededir, kalan tutar `cashDiff` içindedir.

## Yanıtı kaybolan ödemeyi kesinleştirme

`GET /pos/ops/:clientOpId` yanıtını şubede oturum açmış her personel okur; başlatan kişi olması gerekmez.

Personel yalnız kendi adisyonlarını görebiliyorsa ve adisyon başkasınınsa (ödemeden sonra devredilmiş de olabilir) hem bu yanıtta hem kapatmada `ticket: null, hidden: true` gelir. Ödemenin sonucu yine tam söylenir: ekran tablodaki kararı uygular, niyet kaydını kapatır ve adisyonu açmadan masalara döner. `ticket` boşken ekran, işlemin kendi ödemesi olduğunu `payment` alanından doğrular: `paymentMethodId` (silinmiş yöntemde `null`), `kind`, `amount` ve `tip` (kuruş, yoksa 0). Bu alanlar işlemin kimliğini bilen herkese gelir: ödemeyi başka kasiyer sonuçlandırabilir.

Ödemenin yöntemi sonradan düzeltildiyse `payment.originalPaymentMethodId` ilk yöntemi söyler; `hidden` yanıtında da gelir. Ekran niyet kaydını önce `paymentMethodId`, uymuyorsa bu alanla karşılaştırır. Düzeltme yoksa alan gelmez. Kimin neden düzelttiği burada söylenmez.

`applied: false` tek başına **kesin değildir**: istek hâlâ yolda olabilir. Kesin sonuç için:

```
POST /pos/ops/:clientOpId/abandon
{ "ticketId": "…", "startedByMembershipId": "…", "amount": 2000, "approval": { "membershipId": "…", "pin": "…" } }
```

Sunucu, ödemeyle aynı kilitte ya var olan sonucu okur ya da kimliği kapatır ve `GET /pos/ops/:clientOpId` ile aynı biçimde yanıt verir. Satırlar **yukarıdan aşağı** denenir, ilk uyan geçerlidir:

| Yanıt | Anlamı | Ekran |
| --- | --- | --- |
| `cashDiff` dolu (`abandoned` da dolu olsa, `applied` ne olursa olsun) | Nakdin tamamı ya da bir kısmı kasa farkında | Kasa farkı uyarısını göster. Fark çözülmeden yeniden tahsil etme. `applied: true` ise işlenen kısım `payment` içindedir |
| `applied: true`, `payment.status: "SUCCESS"` | Ödeme alınmış, kapatılmadı | Niyet kaydını sil, "Ödeme alınmış" de |
| `applied: true`, `payment.status: "PENDING"` ya da `"PENDING_DEVICE_VOID"` | Sonuç ödeme cihazında, kapatılmadı | Hesap kapalı kalır; bugünkü "cihaza sor" adımları sürer |
| `applied: true`, `payment.status: "FAILED"` ya da `"VOIDED"` | Kart reddedilmiş ya da ödeme silinmiş: para **alınmamış** | Niyet kaydını sil, tahsilatı aç. Yeni ödeme **yeni kimlikle** gönderilir |
| `applied: true`, `payment.status: "RETURNED"` | Ödeme alınmış, sonra müşteriye geri verilmiş | Niyet kaydını sil; yapılacak adisyonun `remaining` değerinden belli olur |
| `applied: true`, `payment: null` | Bu kimlik ödeme değil, başka bir işlem (`type`) | Ödeme kararı verme. Kayıt hatalıdır; adisyonu yenile, kasiyere göster |
| `applied: false`, `abandoned: { at, byName }` | Kimlik kapatıldı, geç gelen aynı ödeme işlenmez | Niyet kaydını sil, tahsilatı aç |

Tabloda olmayan bir `payment.status` gelirse hesap kapalı kalır.

- İşlem tekrarlanabilir, ikinci istek aynı sonucu döner. Adisyonun `version` değeri değişmez.
- Kasa farkı kapatmayı engellemez: ödeme yoksa kimlik, fark tutarın bir kısmı da tamamı da olsa kapatılır; yanıtta `abandoned` ve `cashDiff` birlikte döner. Kapatıldıktan sonra ana kasa kopyası gelirse de ikisi birlikte görünür. Her durumda kasa farkı önceliklidir. Sonradan doğrudan gelen aynı ödeme 409 `POS_PAYMENT_ABANDONED` alır; kuyruktan gelen kopya, tamamı farktaysa eskisi gibi çözülmüş sayılır (`status: "ok"`, `held`).
- Kısmi farkla kapatılmış kimliğin ana kasa kopyası gelirse kalan nakit ikinci bir kasa farkına yazılır (`PAYMENT_ABANDONED`). İki fark panelde ve gün sonunda ayrı satırdır; tekrar gelen kopya yenisini açmaz. `held.amount` bu ödemenin bütün farklarının toplamı, `held.cashDiffId` kalanın kaydı, `held.change` müşteriye verilen para üstüdür. `GET /pos/ops/:clientOpId` ilk farkı `cashDiff`, kalanı `cashDiffRest` alanında verir (aynı biçim; yalnız ikinci fark varsa gelir). Eski ekran `cashDiffRest` alanını yok sayabilir; yeni ekran ikisini toplar.
- Kalan farka yazılırken cihazın "kalanı işle" için türettiği kimlik (`remainingPaymentId`; art arda bölündüyse zincirin ödenmemiş bütün kimlikleri) aynı işlemde kapatılır, nakit hem ödemede hem farkta görünmez. O ödeme sonradan gelirse:
  - doğrudan komutta 409 `POS_PAYMENT_ABANDONED`; ileti paranın kasa farkında olduğunu ve yeniden girilmemesini söyler,
  - kuyruktan ya da ana kasadan çözülmüş sayılır: `status: "ok"`, `held.applied: 0` (zincirin sonu ödenmişse işlenen tutar), `held.cashDiffId` kalan farkın kaydı; yeni fark açılmaz,
  - kimlik de bölünmüşse `held.amount` onun ve kalanın bütün farklarının toplamıdır. Kimliğin hem kendi kalan farkı hem asıl kimliğin kalan farkı varsa ikisi de sayılır; `held.cashDiffId` ve `cashDiffRest` kimliğin kendi kalanını gösterir,
  - kimlik önceden elle, başka adisyonda kapatılmış olsa da aynı kurallar geçerlidir: bağ kimliğin türetilmesinden gelir, adisyona bakılmaz,
  - `GET /pos/ops/<türetilmiş kimlik>` `applied: false`, `abandoned` ve `cashDiff` (kalan fark) döner; kimliğin kendi kısmi farkı da varsa o `cashDiff`, kalan fark `cashDiffRest` alanındadır,
  - bu kimlikle yeni kasa farkı gönderilirse 409 `POS_OP_APPLIED` (`cashDiffId`, `amount`: kayıtlı kalan fark). Nakit zaten farktadır; yeni fark açılmaz, kuyruktaki kayıt silinir ve "kalanı işle" ile yeni ödeme türetilmez. Kasiyerin yazdığı tutar ya da karar (iade / kasada fazla) kayıttakinden başkaysa fark değişmez; karar farkın notuna ve işlem kaydına (`pos.cash_diff_declared`) yazılır, panel raporunda görünür. Bugünkü ekran kaydı iletisiz siler; yeni ekran sunucunun iletisini göstermelidir,
  - başka ödeme yöntemiyle gönderilirse 409 `POS_CASH_DIFF_CONFLICT`.
- Bir kimliğin farkını **ana kasa kopyası** yazdıysa (tamamı ya da işlenemeyen fazlası) cihazın aynı kimlikle gönderdiği kasa farkı da 409 `POS_OP_APPLIED` alır (`cashDiffId`, `amount`: kayıtlı fark); tutar, karar, neden ya da adisyon farklı olabilir, başka karar farkın notuna yazılır. İçeriği tıpatıp aynı istek eskisi gibi `duplicate: true` döner. Başka ödeme yöntemi ve başka şube 409 `POS_CASH_DIFF_CONFLICT` kalır. Farkı **cihazın kendisi** yazdıysa içerik birebir aynı olmalıdır, değilse `POS_CASH_DIFF_CONFLICT`.
- Aynı kimlik zincirinin ödemesi, kapatması, ana kasa kopyası ve kasa farkı isteği sunucuda sıraya girer. İstek adisyon kimliği taşımasa ya da başka adisyonla gelse de nakit bir kez yazılır. Kuyruktan gelen ödeme yoldayken nakdin tamamı farka yazıldıysa ödeme işlenmez, `status: "ok"` ve `held` döner. Aynı ödeme doğrudan gelirse 409 `POS_PAYMENT_ABANDONED` alır. Kapatılmamış ödemede cihaz yalnız fazlayı farka yazdıysa kalanı türetilmiş kimlikle kendisi işler; aynı anda gelen ana kasa kopyası işlenmez, `duplicate` döner.
- Türetilmiş ödeme ana kasa kopyasından **önce** işlendiyse geçerlidir: kopya yalnız ne ödenen ne farka yazılan tutarı farka yazar, kalmadıysa hiçbir şey yazmaz (`duplicate`). İkisi aynı anda gelirse biri kazanır.
- Bu otomatik kapatma adisyon olaylarında ayrı bir `PAYMENT_ABANDONED` satırıdır: kapatan ve başlatan asıl kapatmadaki kişilerdir, `payload.restOf` asıl kimliği, `payload.cashDiffId` farkı gösterir.
- Kısmi farkı olan ama **kapatılmamış** kimlikte ana kasa kopyası kalanı yazmaz (`duplicate`): kalanı cihazın kendisi işler ya da kimliği kapatır.
- `startedByMembershipId` niyet kaydındaki kişidir. İşten ayrılmış kişi de, hesaptan çıkarılıp kaydı silinmiş kişi de kabul edilir; silinmiş kişinin adı (`startedByName`) son kasa işleminden alınır, adı kalmamışsa "Silinmiş kişi" yazılır. Bu hesapta hiç izi olmayan kimlik 400 `POS_ABANDON_STARTER_INVALID` alır. Oturumdaki kişi değilse ve oturumdakinin onay yetkisi yoksa 403 `POS_ABANDON_APPROVAL_REQUIRED`: yetkilinin PIN'i `approval` ile gönderilir. Aynı istek yinelenirse `approval` yine gerekir.
- Onaylayabilecek kişiler: `GET /pos/terminal/approvers?action=PAYMENT_ABANDONED`. PIN'i olan ve bu şubede onay yetkisi bulunan herkestir; PIN denetimi tam olarak bu kişileri kabul eder. PIN'i geçici kilitli olan kişi listede kalır, denenince 423 `POS_PIN_LOCKED` döner.
- Ödeme alamayan terminal (kasa rolünde olmayan) kapatamaz: ödemedeki gibi 403 `TERMINAL_ROLE`.
- Başarılı PIN, onay geçmişine `PAYMENT_ABANDONED` işlemiyle yazılır. Bu işlem onay kuralları ekranında yer almaz.
- Panel adisyon ayrıntısının ve kasa fiş geçmişinin (`GET /pos/receipts/:id`) `events[]` satırında kapatan `actorName`, başlatan `startedByName`, onaylayan `approverName` alanındadır; öteki olaylarda son ikisi boş olabilir.
- Başlatan ve tutar cihazın beyanıdır (`payload.declared: ["startedBy", "amount"]`). Kapatılmış kimlikle ödeme gelirse gerçek gönderen, tutar ve beyan yan yana işlem kaydına yazılır (`pos.payment_abandoned_late`; gönderen ve tutar başına bir kez, kimlik başına en çok beş satır).
- Kapatılmış kimlikle ödeme gelirse 409 `POS_PAYMENT_ABANDONED`. Kuyruktaki kayıt silinmez; kasiyere sunucunun iletisi gösterilir. Ana kasadan aktarılan nakit (kısmi fark varsa kalanı) bu durumda `PAYMENT_ABANDONED` nedeniyle kasa farkına yazılır (`held.reason`, `cashDiff.reason`); notu kimin ne zaman kapattığını ve varsa olası mükerrer ödemeyi yazar. Eski ekran bu nedeni tanımaz ama bozulmaz: ana kasa bildiriminde parantez içinde ham kodu gösterir, uyarının geri kalanı aynıdır; panel raporu sunucunun `reasonLabel` metnini basar. Yeni ekran için önerilen kısa metin: "alınmadı diye kapatılmıştı".
- Yalnız para **alınmadıysa** çağrılır. Para alındıysa aynı `clientOpId` ile ödeme yeniden gönderilir.
- Çevrimdışıyken çağrılamaz: karar cihazda "sunucuda kapatılacak" diye saklanır ve bağlantı gelince, o ödemenin kuyruktaki kopyasından **önce** gönderilir. O zamana kadar cihazdaki karar geçicidir. Sunucu `applied: true` derse ödeme geçerlidir ve ekran bunu bildirir.
- Eski sunucuda uç 404 döner: hesap tahsile açılmaz, yalnız `GET` ile işlenip işlenmediği izlenir.
- Ödeme cihazında bekleyen kart bu yolla kapatılmaz; sunucuda kaydı olduğu için `applied: true` döner ve bugünkü "cihaza sor" adımları sürer.

### Kart çekilmişti, tutar cihazdan iade edildi

Kartı çeken kasa bozuldu ya da açılmıyor, müşterinin parası ödeme cihazından iade ya da iptal edildi. Aynı uca `returnedOnDevice: true` eklenir:

```
POST /pos/ops/:clientOpId/abandon
{ "ticketId": "…", "startedByMembershipId": "…", "amount": 2000, "returnedOnDevice": true, "approval": { "membershipId": "…", "pin": "…" } }
```

- Yetkili PIN'i **her zaman** gerekir; başlatan kendisi olsa da, oturumdaki kişinin onay yetkisi olsa da. Yoksa 403 `POS_ABANDON_APPROVAL_REQUIRED`. Yetkili kendi oturumunda kendi PIN'ini girebilir. Onaylayan listesi kapatmadakiyle aynıdır.
- Yanıt ve sonraki her `GET /pos/ops/:clientOpId`: `applied: false`, `abandoned: { at, byName, returnedOnDevice: { at, byName, approvedBy } }`. Düz kapatmada `returnedOnDevice: null` gelir. Doluysa sonradan dönen kasa müşteriye **ikinci kez iade önermez**, niyet kaydını siler.
- Önce düz kapatılmış kimliğe bu beyan sonradan eklenebilir (aynı istek, aynı adisyon). `at` ve `byName` ilk kapatmanın kalır. Tersi yoktur: beyan geri alınmaz, sonradan gelen düz kapatma onu silmez. İkinci beyan ilkini değiştirmez.
- Ödeme sunucuya işlenmişse (`applied: true`) beyan **yazılmaz**: ödeme adisyondadır, iadesi adisyondan yapılır. Ekran yanıtta `abandoned.returnedOnDevice` görmeden kilidi açmaz.
- Nakit kasa farkını etkilemez; `cashDiff` doluysa yine önceliklidir.
- Kapatılmış kimlikle ödeme gelirse 409 `POS_PAYMENT_ABANDONED` yanıtında da `returnedOnDevice` bulunur; ödeme başka adisyona gelse de. Kimlik başka şubede kapatıldıysa alan gelmez.
- Beyan varken `at` (ISO tarih), `byName` ve `approvedBy` her zaman dolu metindir.
- Sunucu iadeyi cihazdan doğrulayamaz, bu bir beyandır (`payload.declared` içinde). Adisyon geçmişinde ayrı satırdır (`PAYMENT_DEVICE_RETURNED`), işlem kaydında `pos.payment_device_returned`, onay geçmişinde ayrı özetle görünür.
- Destek işareti: `GET /pos/ops/:clientOpId` uygulanmamış ya da kapatılmış işlemde `acceptsDeviceReturn: true` döner. İşaret yoksa alan gönderilmez; eski sunucu 400 verir.

`approval` gönderildiyse PIN artık her durumda sınanır, gerekmese de; hatalıysa istek geri çevrilir.

## Çekilmiş kartı başka personelin kaydetmesi

Ayrı cihazdan kart çekildi, yanıt kayboldu ve kartı çeken kişi yok. Başka personel aynı kimlikle ödemeyi yazar:

```
POST /pos/tickets/:id/commands
{ "type": "PAY", "clientOpId": "<aynı kimlik>", "version": 7, "paymentMethodId": "…", "mode": "AMOUNT", "amount": 2000,
  "externalCardConfirmed": true, "startedByMembershipId": "…", "approval": { "membershipId": "…", "pin": "…" } }
```

- Destek işareti: `GET /pos/ops/:clientOpId` uygulanmamış ve kapatılmamış işlemde `acceptsStartedBy: true` döner. İşaret yoksa alan gönderilmez; eski sunucu 400 verir.
- Başlatan gönderenin kendisiyse alan etkisizdir. Başkasıysa gönderenin onay yetkisi ya da `approval` gerekir: 403 `POS_CHARGE_APPROVAL_REQUIRED`.
- Alan gönderilmezse sunucu başka kişinin çektiğini bilemez ve onay istemez. Göndermek ekranın sorumluluğudur.
- Onaylayabilecek kişiler: `GET /pos/terminal/approvers?action=CHARGE_RECORD`. PIN hataları kapatmadakiyle aynıdır.
- Hesapta izi olmayan başlatan 400 `POS_ABANDON_STARTER_INVALID`; nakit ve `externalCardConfirmed` dışındaki ödemede gelen alan 400 `POS_STARTER_NOT_ALLOWED`.
- Ödemeyi alan (`takenByName`) kaydeden kişidir. Adisyon olayında `startedByName` ve onaylayan görünür; PIN onayı geçmişe `CHARGE_RECORD` işlemiyle yazılır ve onay kuralları ekranında yer almaz.
- Tutar kalandan fazlaysa 422 `PAYMENT_EXCEEDS_REMAINING`; ne ödeme ne onay kaydı oluşur.
- Bölme sürerken `AMOUNT` kabul edilir. Eşit bölme biter. Kişi/kalem bölmesi sürer, tutar hiçbir kişiye yazılmaz.

### Alınmış nakit

Aynı komut nakitte de kullanılır; `externalCardConfirmed` gönderilmez. Kişi, onay, PIN ve kayıt kuralları karttakiyle aynıdır. Farkları:

- Destek işareti ayrıdır: `acceptsCashStarter: true`. Yalnız `acceptsStartedBy` dönen sunucu nakdi 400 ile reddeder.
- `amount` her biçimde (`FULL`, `AMOUNT`, `ITEMS`, `SPLIT`) zorunludur ve adisyona yazılacak tutardır; bahşiş ve para üstü katılmaz. Adisyon değiştiği için tutmuyorsa ya da gönderilmediyse 409 `POS_CASH_AMOUNT_CHANGED` (`amount`: yazılacak tutar); hiçbir şey yazılmaz. Başlatan gönderenin kendisiyse bu denetim yapılmaz.
- `tendered`, `tip`, `lines`, `splitLabel` ve `foreign` olağan ödemedeki gibi gönderilir.
- Nakit, kaydeden cihazın kasasına girer; kasa açık olmalıdır. Nakit sınırı da olağan ödemedeki gibi uygulanır.
- Asıl istek sonradan ya da aynı anda gelirse tek ödeme yazılır; ikincisi `duplicate: true` ile var olan ödemeyi alır.
- Kuyruktan (`offline: true`) gönderilmez: 400 `POS_STARTER_NOT_ALLOWED`.
- Onay geçmişindeki özet "Alınmış nakit kaydedildi. Alan: …" olur.
