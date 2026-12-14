# POS-6: Mutfak, istasyonlar, KDS, yazıcı, yazdırma kuyruğu, cihaz köprüsü

Bu belge POS-6'nın ne yaptığını, sözleşmelerini (yazdırma kuyruğu, cihaz köprüsü,
mutfak komutları) ve Kardo karşılaştırmasını anlatır. Plan: `docs/pos-plan.md`
§4 POS-6; çizelge: `docs/pos-kardo-cizelge.md` §1.E, §3.3, §6, §7.4.

Göç: `20270301001000_pos_6_mutfak_yazici` (bant `…1000`–`…1099`).

## 1. Kavramlar

| Kavram | Model | Not |
| --- | --- | --- |
| Mutfak istasyonu | `PosStation` | Sıcak, Soğuk, Bar, Tatlı, Expo… Vardiya istasyonuyla (`Station`) karışmasın diye panelde "Mutfak istasyonu". Hedef süre ve uyarı eşiği istasyon başına. |
| Yazıcı / KDS | `PosPrinter` | `kind` PRINTER ya da KDS. Bağlantı NETWORK (IP:port), USB (ad), CLOUD (sunucu sürücüsü), NONE (KDS). Arşiv, sıra, varsayılan, yedek yazıcı. |
| Yönlendirme | `PosStationRoute` | Ürün → istasyon/yazıcı; kategori → istasyon/yazıcı (üst kategoriden kalıtım). Ürünün kendi yönlendirmesi kategoriden önce gelir. Yönlendirmesi olmayan ürün varsayılan istasyona gider. |
| Marş | `PosTicketCourse`, `PosTicketLine.course` | HELD → FIRED; SKIPPED (kalemleri sonraki ateşlemeyle gider, 10 sn içinde geri alınır). |
| Mutfak siparişi / kalemi | `PosKitchenOrder`, `PosKitchenItem` | Bir gönderimin bir istasyona düşen parçası; kalem durumları aşağıda. |
| Yazdırma işi | `PosPrintJob` | Kalıcı ve onaylı kuyruk (§3). |
| Köprü | `PosBridge`, `PosDeviceCommand` | Kasa ajanı ya da yerel kabuk; yetenek el sıkışması ve yanıtlı komutlar (§4). |
| Fiş şablonu | `PosReceiptTemplate` (+ sürümler) | BILL, KITCHEN, VOID, MOVE, REPORT, LABEL; şube başına etkin şablon. |
| Yazdırma ayarları | `PosPrintSettings` | Kardo'nun 14 anahtarı + fazlası; kural tablosu (olay × kanal × hedef × kopya). |
| Şube bilgisi | `PosBranchInfo` | Wi-Fi ağları, fiş alt metni, QR bağlantısı. |
| Numaratör | `PosOrderBoard` | Gizli anahtarlı TV adresi `/numarator/:anahtar`. |
| Müşteri ekranı | `PosCustomerDisplay`, `PosSlide` | Canlı adisyon, ödeme kipi, boşta slayt. |
| Garson çağrısı | `PosWaiterCall`, `PosCallButton` | Terminalden, QR'dan ya da masadaki kablosuz zilden. |
| Etiket | `PosLabelPrint` | Ürün/barkod etiketi; fiyatı değişenleri basmak için son basım. |

## 2. Mutfak kalemi ve adisyon kalemi durumları

```
adisyon kalemi:  taslak (sentAt boş) ──SEND / oturum kapanışı──▶ gönderildi
mutfak kalemi:   HELD ──FIRE_COURSE──▶ SENT ──▶ PREPARING ──▶ READY ──▶ SERVED
                   └──────────── her durumdan ──────────────▶ VOIDED (iptal fişi)
```

- Taslak kalem serbestçe çıkarılır; gönderilmiş kalem iptal/zayi ister (POS-4).
- Gönderilmiş kalem iptal edilince (VOID_LINE / WASTE_LINE) mutfak kalemi VOIDED olur,
  KDS kartında kırmızı şerit ve ses, yazıcıya iptal fişi (zayide "ZAYİ").
- Adet değişince KDS kartında "değişti" şeridi ve fark fişi.
- READY → PREPARING/SENT geri alınabilir ("geri al", 5 sn içinde tek dokunuş; sonra
  "geri çağır").
- İki istasyon aynı kalemi aynı anda işaretlerse (`version` ile iyimser
  eşzamanlılık) yalnız biri geçiş yapar; diğeri `409 KDS_ITEM_CHANGED` + güncel
  kalem alır (istemci sessizce tazeler).

## 3. Kalıcı ve onaylı yazdırma kuyruğu (sözleşme)

POS-10a'nın "kalıcı yazdırma kuyruğu arayüzü" bu sözleşmeyi kullanır. Kod:
`apps/api/src/pos/printing/print-queue-machine.ts` (saf durum makinesi),
`print-queue.service.ts` (kuyruk), `print-driver.ts` (bulut sürücüsü).

### 3.1 İş durumları

```
PENDING ──dispatch──▶ DISPATCHED ──RECEIVED (köprü aldı)──▶ ... ──PRINTED──▶ PRINTED (son)
   ▲                      │                                    └──FAILED(kod)──▶ FAILED
   │                      └── alındı onayı 5 sn'de gelmezse ────────────────▶ FAILED (TIMEOUT)
   │                      └── basıldı onayı 60 sn'de gelmezse ──────────────▶ FAILED (TIMEOUT)
   └──── deneme hakkı varsa artan beklemeyle (5 sn, 15 sn, 45 sn, 2 dk, 5 dk) ◀── FAILED
FAILED (art arda 2 hata, yedek yazıcı var) ──▶ yedek yazıcıya aktarılır (PENDING, failStreak 0)
FAILED (deneme hakkı bitti) ──▶ kalıcı hata: terminalde ve panelde uyarı; elle "yeniden dene" ya da "başka yazıcıya gönder"
herhangi (PRINTED hariç) ──iptal──▶ CANCELLED
```

- **Onay fiziksel baskıdan sonra gelir** (Kardo'da iş ana uygulamaya verilince
  onaylanıyor, yazıcı hatası kayboluyor: `K kod/C:88-91`, `K pos/14:98`).
- **Kaybolan iş yok:** her iş veritabanında; köprü bağlanınca ve her yeniden
  bağlanmada bekleyen işleri çeker (`GET /pos/bridge/jobs`), sunucu da canlı akışla
  iter.
- **Çift baskı yok:** iş kimliği köprüde idempotenttir: köprü basılmış iş
  kimliklerini kalıcı olarak saklar; aynı iş yeniden gelirse basmadan `PRINTED`
  onayı yollar. Sunucu `PRINTED` işi bir daha göndermez.
- **Çift iş yok:** iş `dedupeKey` ile oluşturulur (`<clientOpId>:<yazıcı>:<tür>` ya da
  istemcinin `clientRequestId`'si); aynı anahtarla ikinci iş oluşmaz.
- Hata kodları: `PAPER_OUT`, `OFFLINE`, `TIMEOUT`, `COVER_OPEN`, `NO_BRIDGE`,
  `NO_PRINTER`, `UNSUPPORTED`, `DRIVER_ERROR` (bilinmeyen kod `DRIVER_ERROR` sayılır).
- Terminal rozeti: adisyonun işleri `pending` / `printed` / `failed` sayılarıyla
  `GET /pos/kitchen/tickets/:id` içinde; şube özeti `GET /pos/print/status`.
  Köprü yoksa "mutfağa gitmedi" uyarısı.

Uygulamada kesinleşenler:

- **Deneme:** her gönderim (`DISPATCHED`) `attempts`'i bir artırır; köprü
  onayları `attempt` taşır. Eski denemenin onayı (`attempt < attempts`) yok
  sayılır. `PRINTED` ve `CANCELLED` son durumdur; sonraki onaylar etkisizdir.
  Bu denemenin geç gelen `PRINTED` onayı (zaman aşımına düşmüş ya da yedeğe
  aktarılmış iş) işi `PRINTED` yapar: fiş basılmıştır, yeniden basılmaz.
- **Bekleme:** FAILED işte `nextAttemptAt` doluysa yeniden denenecek (terminalde
  "yeniden denenecek"), boşsa kalıcı hata. Deneme hakkı `PosPrintSettings.maxAttempts`
  (6), yedeğe aktarma eşiği `failoverAfter` (2). Yedeğe aktarma yalnız deneme
  hakkı varken ve yedek arşivde değilse, KDS değilse ve aynı şubedeyse olur;
  ilk yazıcı `originalPrinterId`'de kalır. Elle yeniden dene / başka yazıcıya
  gönder yeni deneme hakkı verir (`maxAttempts = attempts + ayar`).
- **Köprü yok:** iş `PENDING` kalır, `errorCode = NO_BRIDGE`, deneme sayılmaz.
  Yazıcısı arşivlenmiş ya da silinmiş iş yedeğe gider; yedek yoksa beklemeden
  kalıcı `FAILED NO_PRINTER`.
- **KDS:** mutfak ekranına iş açılmaz; `enqueue` KDS için `{ id: '', status: 'SKIPPED' }` döner.
- **Gönderim:** `enqueue` işlemin içinde iş açar (aynı `dedupeKey` eşzamanlı
  gelirse `ON CONFLICT DO NOTHING`, var olan iş döner); gönderim işlem
  kaydedilince (`onCommit`). Zamanlayıcı her ~2 sn'de (`PRINT_QUEUE_TICK_MS`;
  testte kapalı, `tick(now)` doğrudan çağrılır) zamanı gelen işleri gönderir ve
  zaman aşımlarını uygular. Hangi hesaplara bakacağını
  `pos_print_queue_account_ids()` söyler (göç `20270301001020_pos_6_kuyruk_ek`).
  İş satırı `FOR UPDATE` ile kilitlenir; köprü kaydı süreç içidir (tek API
  süreci; çok süreçte LISTEN/NOTIFY gerekir).
- **Bağlantıya göre:** `CLOUD` → sunucu sürücüsü `PRINT_DRIVER` (`fake`:
  geliştirme/test varsayılanı, yazıcının `settings.fakeMode` = success /
  paper_out / offline / timeout / cover_open / flaky(`fakeFailFirst`), üretimde
  reddedilir; `none`: üretim varsayılanı, NO_PRINTER). `NETWORK`/`USB` → köprü:
  yazıcı `bridgeTerminalId`'ye bağlıysa yalnız o köprü, değilse şubede yazıcıyı
  `capabilities.print[]`'te (kimlik ya da ad, büyük/küçük harf duyarsız)
  bildiren çevrimiçi köprü.
- **Yazıcı sağlığı** (`ok` / `warn` / `error` / `unknown`): son 24 saatte kalıcı
  hata → error; köprü gerekip yoksa → bekleyen iş varsa error, yoksa warn;
  yeniden denenecek iş ya da son hata son basımdan yeniyse → warn; basım varsa ok.
- **3 parçalı gösterge** (`GET /pos/print/status` → `indicator`): `server`,
  `bridge` (`none` "Köprü yok": köprü isteyen yazıcı var ama yazdırma yeteneği
  bildiren bağlı köprü yok; `warn` "Bazı yazıcılar köprüde yok"; `ok`; `idle`),
  `printers` (`error` / `warn` / `ok` / `none`); ayrıca `warnings[]` ("N fiş
  mutfağa gitmedi: köprü bağlı değil.").

### 3.2 Çevrimdışıyken yazdırma (POS-10a için)

- Terminal çevrimdışıyken adisyon komutları POS-10a'nın kalıcı komut kuyruğunda
  bekler. Komut sunucuya ulaştığında mutfak kaydı ve yazdırma işleri **sunucuda**
  oluşur; `dedupeKey` `clientOpId`'den türediği için yeniden oynatmada iş çoğalmaz.
- Terminalden doğrudan yazdırma isteği (yeniden yazdır, hesap fişi, yazıcıya
  mesaj, çekmece) `clientRequestId` (UUID) taşır ve idempotenttir:
  `POST /pos/print/requests { clientRequestId, kind, ticketId?, printerId?, message?, tableId? }`.
  Çevrimdışı kuyruk aynı isteği aynı `clientRequestId` ile yeniden yollar; sunucu
  ikinci kez iş açmaz, ilk işi döndürür.
- Çevrimdışı kuyruğun arayüzde göstereceği durum: istek kuyrukta ("gönderilmedi"),
  sunucuda iş açıldı (`PENDING`), basıldı (`PRINTED`), hata (`FAILED` + kod).
  Bunun için `GET /pos/print/requests/:clientRequestId` işin güncel durumunu döner
  (yoksa 404 `POS_PRINT_REQUEST_UNKNOWN` = sunucuya henüz ulaşmadı).
- İnternet yokken aynı yerel ağdaki köprüye doğrudan basma bu aşamada yok
  (Yapılmayanlar).

Uygulamada kesinleşenler:

- `kind`: `TEST` (yazıcı zorunlu), `MESSAGE` (yazıcı ve mesaj zorunlu; en çok
  200 karakter, fazlası `400 POS_MESSAGE_TOO_LONG`; boş `POS_MESSAGE_EMPTY`;
  etiket yazıcısına `POS_MESSAGE_LABEL_PRINTER`; ayar `printerMessages`
  kapalıysa `POS_MESSAGE_DISABLED`; `tableId` verilirse masa adı fişte),
  `REPRINT_BILL` (adisyon zorunlu; yazıcı verilmezse şubenin varsayılan
  yazıcısı, yoksa `POS_NO_BILL_PRINTER`), `REPRINT_KITCHEN` (adisyonun mutfak
  fişleri "TEKRAR" bandıyla; yoksa `POS_NOTHING_TO_REPRINT`).
- İşlerin `dedupeKey`'i `req:<clientRequestId>` (birden çok iş açan istekte
  sonrakiler `req:<id>:2`, `req:<id>:3` …).
- Yanıt (POST ve GET aynı): `{ clientRequestId, status, errorCode, error,
  noBridge, duplicate, jobs: [{ id, kind, status, retrying, printerId,
  printerName, attempts, errorCode, error, nextAttemptAt, … }] }`. `status`
  işlerden tek durum: herhangi biri FAILED → `FAILED`; hepsi basıldı →
  `PRINTED`; hepsi iptal → `CANCELLED`; bekleyen varsa `PENDING`; yoksa `DISPATCHED`.
- Terminalden elle: `POST /pos/print/jobs/:id/retry`,
  `POST /pos/print/jobs/:id/reroute { printerId }` (personel oturumu, aynı şube).

## 4. Cihaz köprüsü sözleşmesi

Köprü, şubede bir terminal olarak eşlenir (rol `PRINT_BRIDGE` ya da yerel kabuklu
herhangi bir terminal) ve terminal cihaz anahtarıyla (`Authorization: Bearer ipt_…`)
konuşur. Personel oturumu istemez. Kod: `apps/api/src/pos/printing/bridge*.ts`.

| Uç | Gövde / yanıt |
| --- | --- |
| `POST /pos/bridge/hello` | `{ version, platform, capabilities: { print: [{ id, name, connection }], drawer, bell, barcode, scale, customerDisplay, beep, ecr: [] } }` → `{ bridgeId, terminalId, printers: [{ id, name, connection, host, port, usbName, columns, deviceType, assigned, matched }], receiveTimeoutMs: 5000, printTimeoutMs: 60000, commandTimeoutMs: 5000 }` |
| `GET /pos/bridge/stream` | SSE: `hello`, `job` `{ id, attempt, kind, printer: { id, name, connection, host, port, usbName, columns, deviceType }, document, content, copies, createdAt }`, `command` `{ id, type, payload }`, `ping` (15 sn). El sıkışmadan önce `400 POS_BRIDGE_HELLO_REQUIRED`. |
| `GET /pos/bridge/jobs` | Bu köprünün bekleyen ve gönderilmiş işleri (bağlanınca, yeniden bağlanınca): `{ jobs: [job …] }` |
| `POST /pos/bridge/jobs/:id/ack` | `{ attempt, status: 'RECEIVED' \| 'PRINTED' \| 'FAILED', errorCode?, error? }` → `{ id, ok, applied, ignored, status, attempt }` |
| `POST /pos/bridge/commands/:id/result` | `{ ok, errorCode?, error?, data? }`; bilinmeyen türe `{ ok: false, errorCode: 'UNSUPPORTED' }` |
| `POST /pos/bridge/events` | Köprüden gelen olay: `{ type: 'BELL_PRESS' \| 'SCALE' \| 'BARCODE', payload }` → `{ type, ok, errorCode?, error?, data? }` |

- Her mesaj `{ id, type, payload }`, her yanıt `{ id, ok, error }`.
- Yetenek bildirilmemişse iş köprüye gönderilmez; terminalde "köprü yok / yazıcı
  bu köprüde yok" uyarısı çıkar (iş `PENDING`, kod `NO_BRIDGE`).
- Komut türleri: `DRAWER_OPEN`, `BELL`, `SCALE_READ`, `DISPLAY`, `BEEP`. Yanıt 5 sn
  içinde gelmezse komut `TIMEOUT` olur.
- Kardo'nun Android kabuğu yazdırma ve cihaz komutlarını sessizce düşürüyor
  (`K kod/E:31-32`, `K pos/15:28`); bizde her komuta yanıt zorunlu.

Uygulamada kesinleşenler:

- **Çevrimiçi köprü:** canlı akışı açık ya da son 45 sn içinde istek yapmış.
  İş yalnız canlı akışı açık köprüye itilir; yalnız çekme kipindeki köprü işini
  `GET /pos/bridge/jobs` ile alır (iş o anda o köprüye `DISPATCHED` olur, 5 sn
  alındı süresi başlar). Akış açılınca bu köprüye gönderilmiş ama onaylanmamış
  işler aynı `attempt` ile yeniden itilir, sonra basabileceği bekleyen işler
  oluşturulma sırasıyla gönderilir.
- **Onay:** işi başka köprü almışsa yalnız `PRINTED` onayı kabul edilir (fiş
  basıldıysa bir daha basılmasın); `RECEIVED`/`FAILED` `403 POS_BRIDGE_NOT_ASSIGNED`.
- **Komut hedefi:** isteyen terminalin köprüsü (`PosTerminal.bridgeTerminalId`);
  yoksa terminalin kendisi (yerel kabuk); o da değilse şubedeki canlı akışı açık
  köprü. Hedef köprü bağlı değilse komut beklemeden `NO_BRIDGE`, bağlı ama
  yeteneği yoksa (`drawer`, `bell`, `scale`, `customerDisplay`; BEEP yetenek
  istemez) `UNSUPPORTED` olarak kaydedilir. Her komut `PosDeviceCommand`
  satırıdır (`PENDING → SENT → OK | FAILED | UNSUPPORTED | TIMEOUT | NO_BRIDGE`);
  zaman aşımından sonra gelen yanıt durumu değiştirmez, `result.late` olarak saklanır.
  `clientRequestId` ile idempotent.
- **Terminal uçları:** `POST /pos/device/commands { type: BELL|BEEP|DISPLAY, payload?, clientRequestId? }`,
  `POST /pos/scale/read` → `{ weightKg, stable, canAdd, warning }` (dengesiz
  okumada `canAdd: false`, web "Ekle"yi kapatır), `POST /pos/drawer/open
  { reason: NO_SALE|REFUND|CASH_IN|CASH_OUT, note?, clientRequestId }`
  (`POS_CASH_DRAWER`, yoksa `403 POS_DRAWER_NOT_ALLOWED`), `POST /pos/drawer/payment
  { ticketId, paymentMethodId, clientRequestId? }` (yöntemin `openDrawer` bayrağı
  kapalıysa `400 POS_DRAWER_NOT_FLAGGED`; neden SALE). Sunucu tarafı
  `openDrawerForPayment(ctx, ticketId, paymentMethodId)` (drawer.service.ts)
  işlem kaydedildikten sonra çağrılır. Panel: `GET /pos/drawer/log?branchId&from&to`
  (POS_MANAGE) satışsız açılış sayısıyla; X/Z için `drawerSummary(tx, branchId, from, to)`.
- **Olaylar:** `BELL_PRESS` kayıtlı dinleyiciye gider (`setBellPressHandler`,
  bridge.service.ts; garson çağrısı modülü kaydeder, kayıt yoksa `UNSUPPORTED`);
  `SCALE` `{ weightKg, stable }` son okuma olarak saklanır; `BARCODE` `{ code }`
  `setBarcodeHandler` dinleyicisine gider; bilinmeyen tür `UNSUPPORTED`.

## 5. Kardo'dan aynen alınanlar

(Uygulama ilerledikçe doldurulur.)

## 6. Yapılmayanlar

(Uygulama ilerledikçe doldurulur.)
