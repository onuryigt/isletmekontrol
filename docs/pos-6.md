# POS-6: Mutfak, istasyonlar, KDS, yazıcı, yazdırma kuyruğu, cihaz köprüsü

## Ana dal birleşimi (POS-4b)

1. D·P1–P7, E·P-01…08 — Onay ve promosyon kayıtlarını mutfak, fiş ve yazıcı kayıtlarıyla birleştir. İki göç bandını ve rol yetkilerini koru.
2. D·E1–E6, B·S8, E·S-01/06 — Fiyat ve mutfak komutlarının kalem sınırlarını ayrı sına. Aynı işlemde mutfak kaydını ve geri alma yanıtını koru.
3. D·P1, D·E3, E·S-10 — Terminalde taşıma ile mutfak bildirimlerini, panelde menünün tam sırasını ve izinleri denetle.

**Birleşim kararı.** POS-4b önce alınacağı için `0900`–`0999` ve `1000`–`1099`
bantları korundu. Yeni göç gerekmedi. Tek olay kaydından sonra aynı işlemde
mutfak ve fiş işleri çalışır. Yanıtta olay kimliği, sonuç ve varsa geri alma
önerisi döner. Fiyat değişikliğinde 100, mutfak seçiminde 200 kalem sınırı
var. Mutfak e2e testi stok listesindeki zayi nedenini kullanıyor ve masa
taşıma fişiyle birlikte geri alma önerisini de denetliyor.

**Doğrulama.** Prisma şeması, API tür denetimi, 984 API birim testi, 11 kasa
ajanı testi ve 106 hedefli web testi geçti. Tam web koşusunda 1.289 testten
yalnız §7'deki 9 kroki testi düştü. Web tür denetiminde aynı ad çakışması kaldı.

**Yapılmayanlar.** Port gerektiren `error-reporter` ve veritabanı testleri
yönetici koşusuna kaldı. Geri alma sonrasında KDS kartlarını ve daha önce
basılmış fişleri düzeltmek için yeni bir kural eklenmedi. Özellikle masa
taşıma geri alındığında mutfak kartının masa adı ayrıca denetlenmeli.

## Ana dal birleşimi (POS-7)

1. E·S-01/03/06/10 — Mutfak, yazıcı, paket ve QR kayıtlarını şemada, hesap filtresinde ve POS modülünde birleştir.
2. A·S-10, A·P-58F — Kalem eklerken tartı barkodunu çöz ve sipariş kanalının fiyatını uygula.
3. E·P-01…14, E·S-01/02/03 — İki tarafın rotalarını koru, menü sırasını ve izinleri birlikte sına.

**Birleşim kararı.** POS-6'nın 19 ve POS-7'nin 10 tablosu hesap filtresinde.
Mevcut `1000`, `1020` ve `1200` göçleri yeterli. Tartıdan gelen miktar
korunuyor, satış fiyatını kanal belirliyor. Terminal testi aynı masa
kartında mutfak ve QR çağrılarının birlikte göründüğünü doğruluyor.

**Doğrulama.** Prisma şeması ve API tür denetimi geçti. Hedefli 241 API
ve 138 web testi geçti. Tam web koşusunda 1.229 testten yalnız `posFloor`
dosyasındaki 9 test düştü. Web tür denetiminde aynı dosya adı çakışması
kaldı. Tam API birim koşusunda `error-reporter` içindeki 3 test yerel port
açamadı. Bu dosya dışındaki 941 test geçti.

**Yapılmayanlar.** Bu birleşimde POS-7'nin sahte mutfak ve yazdırma
bağlantıları korundu. Gerçek kuyruk bağlantısında §5'teki `PICKUP`
varsayımına dikkat edilmeli. POS-7 gel-al için `TAKEAWAY` kullanıyor.
Veritabanı ve port gerektiren testleri yönetici çalıştıracak.

## Ana dal birleşimi

1. E·S-01/06/08/11/12/13 — mutfak ve yazıcı kayıtlarını uzaktan onay, terminal girişi, mesai ve sürüm denetimiyle birleştir.
2. B·S8, KP-101 — marş değişikliğinde istasyon ve sipariş bağını doğrula.
3. E·P-01…08, E·S-01/02, E·A-01 — menü izinlerini ve ekran renklerini denetle. Bilinen hataları önceki koşuyla karşılaştır.

**Birleşim kararı.** Prisma'da iki tarafın hesap ilişkileri, tabloları ve
dizinleri korundu. POS-6'nın `1000` ve `1020` göçleri ile POS-10c'nin `1500`
göçü yeterli. Modülde uzaktan onay ve terminal girişiyle birlikte mutfak,
yazıcı ve fiş kayıtları var. Terminalde mesai sorusu ve sürüm bandı
`KitchenEvents` içinde. El terminalinin Gönder eylemi kirayı bırakınca
POS-6 aynı işlemde taslakları mutfağa iletiyor.

**Düzeltmeler.** Marş değişikliğinde hedefteki bekleyen kart aynı hesap,
şube, adisyon, istasyon ve yazıcı kümesine aitse kullanılıyor. Bileşenler
ayrı kalıyor. Marş, KDS ve numaratör testlerindeki SQL saatleri UTC.
TV ve gece kipi renkleri ortak palete taşındı. Menü testinin eski listesi
11 yeni yönetim bağlantısını içermiyordu. Tam sıra denetimi korundu,
satış ve onay yetkileri ayrı sınandı.

**Doğrulama.** Prisma doğrulaması, 241 API birim testi (11 anlık görüntü)
ve 157 hedefli web testi geçti. API tür denetimi geçti. Tam web koşusunda
1.221 testten 1.212'si geçti. Web tür denetiminde ve tam web koşusunda
yalnız §7'deki dosya adı çakışması kaldı.

## Devralma planı ve ara kayıttan kalanlar

Ara kayıt `4c603ae` sunucu, göç, kasa ajanı ve e2e senaryolarını içeriyor.
On beş ekran yer tutucuydu. Satış bağlantıları, web testleri, hesap ayrımı
ve gerçek uçlarla sözleşme denetimi eksikti. Sıra şöyle.

1. E·S-01, C·P3-18, KP-112 — KDS seçimi, expo, hazır, geri alma, bildirim, bağlantı ve rapor.
2. E·P-02/03, E·S-06, F·K-01, KP-108/109/121 — yazıcı, istasyon, yönlendirme, köprü, kuyruk, yedek ve arşiv.
3. E·P-06/07, E·A-01/02, B·A1, KP-73/74 — şube, Wi-Fi, kurallar, marş adları, blok editörü, ön izleme ve deneme.
4. E·P-04/05/08, E·S-02, KP-72/120 — numaratör ve TV, arka ekran, slayt ve ödeme sinyali.
5. E·P-01, A·S-10, E·S-10, D·S6 — etiket, tartı, garson zili, çekmece ve kayıtlar.
6. B·S8, D·E1/2, KP-35/36/101/124 — satıştan gönderim, marş, iptal ve zayi, fiş, mesaj, durum ve uyarılar.
7. Hesap sınırlarını, kabul maddelerini ve sahte sürücüyü test et. Sonuçları ve birleşim notlarını kaydet.

Bu belge POS-6'nın ne yaptığını, sözleşmelerini (yazdırma kuyruğu, cihaz köprüsü,
mutfak komutları) ve Kardo karşılaştırmasını anlatır. Plan: `docs/pos-plan.md`
§4 POS-6; çizelge: `docs/pos-kardo-cizelge.md` §1.E, §3.3, §6, §7.4.

`…1000`–`…1099` bandındaki iki göç ara kayıttan geldi.
`20270301001000_pos_6_mutfak_yazici` tabloları, `20270301001020_pos_6_kuyruk_ek`
kuyruk taramasını içeriyor. Devralmada yeni göç gerekmedi.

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
  kalem alır (istemci hatayı gösterir ve listeyi tazeler).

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

- **Basıldı onayı sürücü başarı bildirdikten sonra gelir** (Kardo'da iş ana uygulamaya verilince
  onaylanıyor, yazıcı hatası kayboluyor: `K kod/C:88-91`, `K pos/14:98`).
- **Kaybolan iş yok:** her iş veritabanında; köprü bağlanınca ve her yeniden
  bağlanmada bekleyen işleri çeker (`GET /pos/bridge/jobs`), sunucu da canlı akışla
  iter.
- **Tekrar gelen iş** köprüde kimliğiyle tanınır. köprü basılmış iş
  kimliklerini kalıcı olarak saklar; aynı iş yeniden gelirse basmadan `PRINTED`
  onayı yollar. Sunucu `PRINTED` işi bir daha göndermez. Çıktının cihaza
  yazılması ile yerel başarı kaydı arasında elektrik kesilirse aynı fiş tekrar
  çıkabilir. TCP/USB yazma başarısı kâğıdın çıktığını tek başına kanıtlamaz.
- **İşin tekilliği** — iş `dedupeKey` ile oluşturulur (`<clientOpId>:<yazıcı>:<tür>` ya da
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
- **Bekleme sınırı:** mutfağa giden fişler (mutfak, iptal, taşıma, mesaj) 30 dakikadan,
  ötekiler 2 saatten uzun beklediyse gönderilmez: iş `EXPIRED` koduyla kalıcı hata olur,
  elle yeniden denenebilir. Süre oluşturulmadan ya da son elle yeniden deneme/aktarmadan
  sayılır (`maxWaitMs`, `waitingSince`). Kasa ya da yazıcı saatler sonra açıldığında eski
  siparişler mutfağa dökülmez.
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
  mesaj) `clientRequestId` (UUID) taşır ve idempotenttir:
  `POST /pos/print/requests { clientRequestId, kind, ticketId?, printerId?, message?, tableId? }`.
  Çevrimdışı kuyruk aynı isteği aynı `clientRequestId` ile yeniden yollar; sunucu
  ikinci kez iş açmaz, ilk işi döndürür.
  Ödeme fişi (`kind: PAYMENT_RECEIPT`, `paymentId`) ayrıca ödemeye göre tekildir:
  `docs/sozlesme/odeme-dugmesi.md` §4.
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
  noBridge, duplicate, jobs: [{ id, revision, kind, status, retrying, printerId,
  printerName, attempts, errorCode, error, nextAttemptAt, … }] }`. `status`
  işlerden tek durum: herhangi biri FAILED → `FAILED`; hepsi basıldı →
  `PRINTED`; hepsi iptal → `CANCELLED`; bekleyen varsa `PENDING`; yoksa `DISPATCHED`.
- Aynı şubedeki personel terminali `POST /pos/print/jobs/:id/retry` için
  `{ expectedRevision }`, `POST /pos/print/jobs/:id/reroute` için
  `{ printerId, expectedRevision }` gönderir. Paneldeki tekrar, aktarım ve iptal
  işlemlerinde de sürüm zorunludur. İstemci gördüğü işin `revision` değerini
  aynen kullanır. Eski terminal ve panel sürümlerini sunucuyla birlikte güncelleyin.
- Sunucu şube kontrolünden sonra kilitli satırın sürümünü karşılaştırır.
  Eksik veya eski sürümde `409 POS_PRINT_CHANGED` döner. Güncel durumu
  yeniden okuyun. Yeni sürümle kendiliğinden tekrar göndermeyin.
- Otomatik tekrar bekleyen işte `409 POS_PRINT_RETRYING` yeniden denemeyi ve
  yazıcı değişikliğini durdurur. Teslim belirsizse yazıcıyı ve köprüyü kontrol
  edin. Bu koruma aynı kuyruk işi içindir. Bilerek yeni bir fiş oluşturmak
  ayrı bir işlemdir.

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
- **Olaylar** — `BELL_PRESS` kayıtlı dinleyiciye gider. Özel dinleyici yoksa
  `fakeWaiterBell` aynı hesabın şubesinde kodu kayıtlı zil için çağrı açar.
  Tanımsız kod `UNKNOWN_BUTTON` döner.
  `SCALE` `{ weightKg, stable }` son okuma olarak saklanır; `BARCODE` `{ code }`
  `setBarcodeHandler` dinleyicisine gider; bilinmeyen tür `UNSUPPORTED`.

## 5. Devralmada tamamlananlar ve Kardo karşılaştırması

Mevcut API, göçler, rotalar ve kasa ajanı korundu. On iki panel sayfası ve üç
cihaz ekranı gerçek uygulama uçlarına bağlandı. İnceleme için yerel Git
kaydındaki `origin/kardo-canli-inceleme` dalının `kod/C-altyapi.md` ve
`kod/E-mobil-pos.md` belgeleri kullanıldı. Aşağıdaki farklar kod ve test
senaryolarını gösterir. Gerçek cihazda karşılaştırma yapılmadı.

| Blok | Akış | Görünür ek |
| --- | --- | --- |
| E·P-01 | Ürün, barkod, alan, kopya, A4 veya 60×40 mm PDF ve etiket yazıcısı | Son basımdan beri fiyatı değişenler, kg birim fiyatı |
| E·P-02, E·P-03 | Yazıcı ve KDS tanımı, sıra, şube, istasyon, ürün ve kategori yönlendirmesi, hazır istasyonlar | Son basım ve hata, yedek, arşiv sırasında taşıma, kategori önerisi |
| E·P-04, E·P-05, KP-72 | KDS ve kanal seçimi, TV'de üç sütun, zil numarası, tema ve ses | QR ile bağlantı, anahtar yenileme, gecikmiş bağlantı uyarısı, kalan süreye göre düşürme |
| E·P-06, E·P-07, KP-73/74 | Şablon listesi, kopyalama, blok seçenekleri, etkinleştirme, varsayılana dönüş | Son adisyonla ön izleme, sürümden dönüş, kaydetmeden deneme ve çıkış uyarısı, alerjen, not ve marş bandı |
| E·A-01, E·A-02, B·A1 | Şube Wi-Fi bilgileri, QR, marş adları, tek satır ve bileşen tercihi, olay, kanal, hedef ve kopya | Kural başına ön izleme, kafe, restoran ve paket hazır ayarları |
| E·P-08, E·S-02, KP-120 | Medya ve ürün slaytları, zamanlama, adisyon, ödeme sinyali, süreli karekod | Aynı cihazda ikinci pencere, bağlantı kaybında sepeti temizleme, kurulum adımları |
| E·S-01, C·P3-18, KP-112 | İstasyon seçimi, aktif ve tamamlanan kartlar, sayaçlar, bildirimler, hazır, geri çağırma ve servis | Expo, gecikme rengi, gece kipi, tekli ve toplu hazır, 5 saniye geri alma, ürün hazırlama raporu |
| E·S-06, F·K-01, KP-108/109/121 | Köprü el sıkışması, kalıcı yerel ve sunucu kuyruğu, yeniden çekme, yanıt ve hata | Terminalde hata kodu ve köprü uyarısı, panelde deneme geçmişi ve yedeğe aktarma |
| B·S8, D·E1/2, KP-35/36/101/124 | Satıştan seçili veya toplu gönderim, bekletme, atlama, iptal, zayi, yeniden basım ve mesaj | Atlamayı 10 saniye geri alma, açık marş numarası, ödeme öncesi bekleyen marş seçimi |
| A·S-10, E·S-10, D·S6 | Tartı, barkod, garson çağrısı, kayıtlı zil ve çekmece | Kararsız tartıda ekleme engeli, çağrı süresi raporu, satışsız açılış sayısı |

### Uygulama kararları ve sonraki aşamalar

- Oturum kapandığında yalnız kilitli işlemde görülen üst taslaklar kaydedilir.
  Önceden kapanmış oturumlar zaman tahminiyle gönderilmez. Mutfak ve fişler
  adisyonla aynı işlemde oluşur. Kalem ve bileşenlerin hedefleri ayrılır.
  Kuver, kişi başına servis ücretinin uygulanması veya kişi sayısının artmasıdır.
- Bir yazıcıda aynı fiş birden çok kurala uyarsa en yüksek kopya sayısı geçer.
  Cihaz kopyası ile kural kopyası çarpılır. Müşteri kopyası dahil üst sınır
  30'dur. Etiketler en çok dokuzluk işlere ayrılır. Fiyatı sunucu belirler.
- KDS 8 saniye sinyal alamazsa 6 saniyede bir tam liste ister. Canlı yayın
  dönünce sürüm imleciyle değişen kartları birleştirir. TV ve müşteri ekranı
  süreleri sunucu saatine göre hesaplanır.
- `POST /pos/receipt-templates/test` ön izlemenin belge ve metnini,
  `POST /pos/labels/print` şubenin etiket şablonunu kuyruğa verir.
  `GET /pos/customer-display/local` personelin oturumundaki şubeyi kullanır.
  Misafir ağı bilgileri fişte ve müşteri ekranında görünebilir. Şube kaydına
  yalnız müşteriye duyurulacak ağ girilmelidir.
- POS-5 için mevcut PAY akışında bekleyen marş ödemeyi durdurur. Çekmece
  ödeme kaydı ve yöntem bayrağı doğrulandıktan sonra ödeme kimliğiyle açılır.
  POS-4b birleşince iptal ve zayi yetkileri yeniden sınanmalı.
- POS-7 için masaya bağlı olmayan `TAKEAWAY` mevcut hızlı satıştır.
  `PICKUP` gel-al, `DELIVERY` paket kabul edildi. POS-7 paket onayında
  kilitli işlemde kalemlere `sentAt` yazdıktan sonra, oturum kapanmadan
  `confirmDeliveryKitchen(tx, ctx, ticketId, clientOpId)` çağırmalı.
  Yalnız o hesaba ve şubeye ait, henüz mutfak kaydı olmayan üst kalemler
  `DELIVERY_CONFIRM` kuralından geçer.
- POS-8 için onaylı `NO_SALE` sayısı rapor fişinde ayrı satırdır.
  POS-10a tekrar gönderimde §3.2'deki kimliği korumalı.

## 6. Test kapsamı

| Kabul | Denetim |
| --- | --- |
| Tek gönderim, çoklu yazıcı, bileşen, iptal, zayi ve marş | `kitchen-routing`, `kitchen-hook`, `courses`, e2e `pos-kitchen`, `pos-kitchen-courses` |
| KDS durumları, kopuş ve dönüş, TV'de iki saniye ve süre bitimi | `board`, web `kds/pos6.test.tsx`, e2e `pos-kds`, `pos-board` |
| Yeniden deneme, yedek, onay, yinelenen iş, mesaj sınırı ve köprü yokluğu | `print-queue-machine`, `print-driver`, kasa ajanı testleri, iki web testi, e2e `pos-print-queue`, `pos-bridge` |
| 42/48 sütun, kural ve kopyalar, şablon ile çıktı eşliği | `receipt-render`, `document-text`, `print-settings`, web `panel/pos/pos6.test.tsx`, e2e `pos-receipt`, `pos-kitchen-isolation` |
| Çekmece, tartı, etiket, slayt ve garson | `weighed-barcode`, `labels`, `kitchen-notifications`, web cihaz testi, e2e `pos-drawer`, `pos-labels`, `pos-display`, `pos-waiter` |
| Hesaplar arası okuma ve yazma, sahte sürücü, tekrar eden istek | `kitchen-notifications`, iki hesapla e2e `pos-kitchen-isolation` |

Yerel sonuçlar aşağıdaki komutlarla alındı.

```sh
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/kitchen/*.spec.ts src/pos/printing/*.spec.ts)
(cd apps/web && npx --offline vitest run src/pages/pos src/pages/panel/pos/pos6.test.tsx)
node --test --test-name-pattern='ESC/POS kodlayıcı|SSE ayrıştırıcı|kalıcı yazdırma kuyruğu|terazi ve yapılandırma' apps/kasa-ajani/test/yazdirma.test.js
NODE_OPTIONS=--max-old-space-size=6144 npm run typecheck
git diff --check
```

Hedefli API koşusunda 12 dosyada 81 test ve 11 anlık görüntü, webde 6
dosyada 94 test, kasa ajanında portsuz 11 test geçti. Önceki geniş API
koşusunda `observability/error-reporter.spec.ts` içindeki üç test yerel
port açamadı (`EPERM`). Web tip denetiminde `FloorDesigner` ve
`floorDesigner` çakışması kaldı. Bu dosyalara dokunulmadı.

## 7. Yapılmayanlar

- **Ana dal birleşimi.** macOS'ta `FloorDesigner` ve `floorDesigner` ayrımı
  yüzünden `posFloor.test.tsx` içindeki 9 test geçmedi. Dosyalara dokunulmadı.
  `pos-profiles` için ana daldaki işletme kontrolü korundu. Bu test, hesap
  sınırı, saat dilimi, uzaktan onay ve mutfak e2e sonuçları yönetici koşusunu
  bekliyor. Önceki koşudaki `bonus` ve `task-recurrence-photos` ana dalda da
  düştüğü için değiştirilmedi.
- **Abonelik hatırlatması.** `billing-notices.e2e-spec.ts:165–169` bitişi
  PostgreSQL saatiyle iki gün ileri yazıyor. `scheduledNotices` uygulama
  saatinden kalan süreyi yukarı yuvarlıyor. Sabit zaman deneyinde 48 saat
  için 2, 48 saat + 1 ms için 3 gün çıktı. Günlükte veritabanı ve uygulamanın
  zaman damgaları bulunmadığından önceki koşudaki farkın kaynağı kesinleşmedi.
  Test ve bildirim kodu ana dalla aynı. POS-6 kapsamında değiştirilmedi.
- Veritabanı ve port isteyen e2e testleri, tüm kasa ajanı testleri ve
  tarayıcıda uçtan uca görsel denetim bu ortamda çalıştırılmadı. Aşağıdaki
  komutlar yönetici ortamında, `TEST_ADMIN_URL` tanımlanarak çalıştırılmalı.
  Hesap yalıtımı ve TV'deki iki saniye hedefinin uçtan uca doğrulaması bu
  koşuya bağlı.
- Gerçek sürücü, yazıcı, çekmece, tartı, barkod okuyucu ve masa zili
  denenmedi. Sahte sürücüler ve komut yanıtları kullanıldı. Cihazdan fiziksel
  baskı teyidi, üretici durum protokolü ve donanım testi gerektiriyor.
- Uygulama kapalıyken sipariş ve çağrı bildirimi için `KitchenPushDriver`
  ve son 500 iletiyi bellekte tutan sahte sağlayıcı var. İşletim sistemi
  bildirimi, cihaz belirteci, kalıcı teslim ve tekrar denemesi dış sağlayıcıya bağlı.
- Gerçek ödeme, bölme, iade ve cari hareketi POS-5'e, paket onayı kaynağı,
  QR menü ve sadakat bilgisi POS-7 ve ilgili aşamalara bırakıldı. Ödeme QR'ını
  sağlayıcı vermeli. Tam X/Z akışı POS-8'e, resmi belge ve ÖKC POS-9'a,
  çevrimdışı komut kuyruğu ve doğrudan yerel basım POS-10a'ya bağlı.
- Eşleme kodunu mevcut terminal paneli üretir. Müşteri ekranı kod girişi ve
  kurulumu gösterir, kendi kendine kod üretmez. TV bağlantısının açık değeri
  oluşturma ve yenilemede gösterilir. Ayrı kiosk slayt yönetimi POS-6 dışında.
- Köprü ve canlı yayın kayıtları tek API sürecinde çalışır. Çok süreçli
  dağıtımda ortak olay aktarımı gerekir. Gerçek cihaz ve diğer aşamalar
  doğrulanana kadar sayfa bazında kesin üstünlük sonucu verilmedi.

```sh
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-{board,bridge,display,drawer,kds,kitchen,kitchen-courses,kitchen-isolation,labels,print-queue,receipt,waiter}.e2e-spec.ts)
node --test apps/kasa-ajani/test/yazdirma.test.js
```

## 8. Değişen dosyalar

Ara kayıt üzerine 65 dosya güncellendi, 10 dosya eklendi. Kalın yazılanlar yenidir.

| Dizin | Dosyalar |
| --- | --- |
| `apps/api/src/pos` | `floor-terminal.service.ts`, `tickets.service.ts` |
| `apps/api/src/pos/kitchen` | `kds.service.ts`, `kitchen-events.service.ts`, **`kitchen-hook.spec.ts`**, `kitchen-hook.ts`, **`kitchen-notifications.spec.ts`**, **`kitchen-notifications.ts`**, `kitchen-routing.spec.ts`, `kitchen-routing.ts`, `kitchen.controller.ts`, `kitchen.service.ts`, `waiter-calls.service.ts` |
| `apps/api/src/pos/printing` | `bridge.service.ts`, `customer-display.controller.ts`, `customer-display.service.ts`, `device.service.ts`, `drawer.service.ts`, `labels.controller.ts`, `labels.service.ts`, `print-queue.service.ts`, `print-settings.spec.ts`, `print-settings.ts`, `print-terminal.service.ts`, `print-types.ts`, `printers.dto.ts`, `printers.service.ts`, `receipt-render.spec.ts`, `receipt-render.ts`, `receipts.service.ts`, `templates.controller.ts`, `templates.dto.ts`, `templates.service.ts` |
| `apps/api/test` | `pos-bridge.e2e-spec.ts`, `pos-drawer.e2e-spec.ts`, `pos-kitchen-courses.e2e-spec.ts`, **`pos-kitchen-isolation.e2e-spec.ts`**, `pos-kitchen.e2e-spec.ts`, `pos6-kit.ts` |
| `apps/kasa-ajani/src/yazdirma` | `escpos.js`, `kopru.js` |
| `apps/kasa-ajani/test` | `yazdirma.test.js` |
| `apps/web/src/api` | `client.ts` |
| `apps/web/src/lib` | `pos.ts`, `posFloor.ts` |
| `apps/web/src/pages/panel/pos` | **`KitchenPanel.tsx`**, **`pos6.test.tsx`** |
| `apps/web/src/pages/panel/pos/printers` | `PosCallButtonsPage.tsx`, `PosDrawerLogPage.tsx`, `PosKitchenReportPage.tsx`, `PosPrintQueuePage.tsx`, `PosPrintersPage.tsx`, `PosStationsPage.tsx` |
| `apps/web/src/pages/panel/pos/receipts` | `PosBoardsPage.tsx`, `PosDisplaysPage.tsx`, `PosLabelsPage.tsx`, `PosPrintSettingsPage.tsx`, `PosTemplateEditorPage.tsx`, `PosTemplatesPage.tsx` |
| `apps/web/src/pages/pos` | `FloorScreen.tsx`, `QuantityDialogs.tsx`, `SaleScreen.tsx`, `StatusScreens.tsx`, `TerminalApp.tsx`, **`deviceScreen.tsx`**, `liveStream.ts`, `posApi.ts` |
| `apps/web/src/pages/pos/board` | `BoardPage.tsx` |
| `apps/web/src/pages/pos/display` | `CustomerDisplayPage.tsx` |
| `apps/web/src/pages/pos/kds` | `KdsPage.tsx`, **`TerminalKitchen.tsx`**, **`pos6.test.tsx`**, **`useKitchen.ts`** |
| `docs` | `pos-6.md`, `pos-devir.md` |

### İşletme logosu ve müşteri ekranı tasarımı

- PIN sayfasında **⋮ → İşletme logosu** ilgili işletmenin panelini açar. Panelde **İşletmeler → Logo** üzerinden de ulaşılır. Değişiklik için panel oturumu ve işletme düzenleme yetkisi gerekir. PNG, JPEG ve WebP için üst sınır 1 MB. Logo PIN ve mutfak ekranında açılışta yüklenir. Dosya okunamazsa giriş çalışmaya devam eder.
- **Satış ekranı → Müşteri ekranı ve slaytlar → Karşılama ekranı** bölümünde düzen, renk, mesaj, logo görünürlüğü ve medya boyutlandırmasını ayarlayın. Yatay ve dikey ön izlemeden sonra **Tasarımı kaydet** ile tüm işletmeye uygulayın. Şubeye özel medya için slayt eklerken şube kapsamını seçin.
- Görseller 2 MB, MP4 ve WebM videoları 25 MB ile sınırlıdır. Slayt dosyaları bağlantıyı bilenlere açıktır. Yalnızca tanıtım amaçlı, herkese gösterilebilecek içerik yükleyin. Video sessiz başlar. Oynatılamayan medya atlanır ve bir dakika sonra tekrar denenebilir. Ödemede geçerli karekod önceliklidir.
- Yayında önce Prisma migration ile nullable customer_display sütununu ekleyin. API ve web istemcisini birlikte güncelleyin. Sunucuda dosya depolama kalıcılığını, yükleme sınırını ve video için HTTP Range desteğini kontrol edin. Saha testinde ikinci monitörde uzun adisyon, karekod süresinin dolması, şube değişimi ve logo kaldırmayı doğrulayın.
