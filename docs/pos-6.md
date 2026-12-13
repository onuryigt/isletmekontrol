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

POS-10a'nın "kalıcı yazdırma kuyruğu arayüzü" bu sözleşmeyi kullanır.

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
  `NO_PRINTER`, `UNSUPPORTED`, `DRIVER_ERROR`.
- Terminal rozeti: adisyonun işleri `pending` / `printed` / `failed` sayılarıyla
  `GET /pos/kitchen/tickets/:id` içinde; şube özeti `GET /pos/print/status`.
  Köprü yoksa "mutfağa gitmedi" uyarısı.

### 3.2 Çevrimdışıyken yazdırma (POS-10a için)

- Terminal çevrimdışıyken adisyon komutları POS-10a'nın kalıcı komut kuyruğunda
  bekler. Komut sunucuya ulaştığında mutfak kaydı ve yazdırma işleri **sunucuda**
  oluşur; `dedupeKey` `clientOpId`'den türediği için yeniden oynatmada iş çoğalmaz.
- Terminalden doğrudan yazdırma isteği (yeniden yazdır, hesap fişi, yazıcıya
  mesaj, çekmece) `clientRequestId` (UUID) taşır ve idempotenttir:
  `POST /pos/print/requests { clientRequestId, kind, ticketId?, printerId?, message? }`.
  Çevrimdışı kuyruk aynı isteği aynı `clientRequestId` ile yeniden yollar; sunucu
  ikinci kez iş açmaz, ilk işi döndürür.
- Çevrimdışı kuyruğun arayüzde göstereceği durum: istek kuyrukta ("gönderilmedi"),
  sunucuda iş açıldı (`PENDING`), basıldı (`PRINTED`), hata (`FAILED` + kod).
  Bunun için `GET /pos/print/requests/:clientRequestId` işin güncel durumunu döner
  (yoksa 404 = sunucuya henüz ulaşmadı).
- İnternet yokken aynı yerel ağdaki köprüye doğrudan basma bu aşamada yok
  (Yapılmayanlar).

## 4. Cihaz köprüsü sözleşmesi

Köprü, şubede bir terminal olarak eşlenir (rol `PRINT_BRIDGE` ya da yerel kabuklu
herhangi bir terminal) ve terminal cihaz anahtarıyla (`Authorization: Bearer ipt_…`)
konuşur. Personel oturumu istemez.

| Uç | Gövde / yanıt |
| --- | --- |
| `POST /pos/bridge/hello` | `{ version, platform, capabilities: { print: [{ id, name, connection }], drawer, bell, barcode, scale, customerDisplay, ecr: [] } }` → `{ bridgeId, printers: [...atanmış yazıcılar], receiveTimeoutMs: 5000, printTimeoutMs: 60000, commandTimeoutMs: 5000 }` |
| `GET /pos/bridge/stream` | SSE: `job` `{ id, attempt, printer: { id, connection, host, port, usbName, columns, deviceType }, document, content, copies }`, `command` `{ id, type, payload }`, `ping` |
| `GET /pos/bridge/jobs` | Bu köprünün bekleyen ve gönderilmiş işleri (bağlanınca, yeniden bağlanınca) |
| `POST /pos/bridge/jobs/:id/ack` | `{ attempt, status: 'RECEIVED' \| 'PRINTED' \| 'FAILED', errorCode?, error? }` |
| `POST /pos/bridge/commands/:id/result` | `{ ok, errorCode?, error?, data? }`; bilinmeyen türe `{ ok: false, errorCode: 'UNSUPPORTED' }` |
| `POST /pos/bridge/events` | Köprüden gelen olay: `{ type: 'BELL_PRESS' \| 'SCALE' \| 'BARCODE', payload }` |

- Her mesaj `{ id, type, payload }`, her yanıt `{ id, ok, error }`.
- Yetenek bildirilmemişse iş köprüye gönderilmez; terminalde "köprü yok / yazıcı
  bu köprüde yok" uyarısı çıkar (iş `PENDING`, kod `NO_BRIDGE`).
- Komut türleri: `DRAWER_OPEN`, `BELL`, `SCALE_READ`, `DISPLAY`, `BEEP`. Yanıt 5 sn
  içinde gelmezse komut `TIMEOUT` olur.
- Kardo'nun Android kabuğu yazdırma ve cihaz komutlarını sessizce düşürüyor
  (`K kod/E:31-32`, `K pos/15:28`); bizde her komuta yanıt zorunlu.

## 5. Kardo'dan aynen alınanlar

(Uygulama ilerledikçe doldurulur.)

## 6. Yapılmayanlar

(Uygulama ilerledikçe doldurulur.)
