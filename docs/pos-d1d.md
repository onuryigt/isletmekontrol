# POS-D1d · Salon ve masalar

## Ana dal birleşimi (`bc3303c`)

1. **C·P3-03/15, D·P1…7** — Masa ve promosyon denetim kayıtlarını, modül kayıtlarını, panel yollarını ve menü beklentilerini birleştir.
2. **C·P3-08…10/19, D·E3** — Ad verme, bekleyen onay, QR ve mutfak çağrılarını taşıma ve birleştirme ile aynı ekranda koru. Telefon düzeninde tek çekmece kullan.
3. **C·P3-16** — Fiş süresiyle bölümün renk tabanını birlikte sına. Planı, çizelgeyi ve göç bantlarını denetle.

On dosyadaki çakışmalar çalışma ağacında çözüldü. Yeni göç yok.
Çizelgede C·P3-10 ve 19 için salon testleri, D·P1…7 için §8 esas alındı.
POS-6 fişle birlikte hesap isteği de kaydettiği için ilk birleşimde renk
eşiği beş dakika sonra geri gelmiyordu. İki testle doğrulandı ve düzeltildi.
Kart “Hesap istendi” bilgisini korur. Yeni istek, başka adisyondaki istek
ve ödeme sırasında zamanlayıcı nötr kalır.

**Doğrulama.** Çevrimdışı Prisma üretimi ve `npm run typecheck` geçti.
UTC'de 34 dosyada 288 API birim testi (POS, hesap süzgeci, demo) ve
22 dosyada 375 POS web testi geçti. İstanbul saat diliminde 30 salon testi
ayrıca geçti. İşaret taraması ve iki tarafa göre boşluk denetimi temiz.

### Yapılmayanlar

- C·P3-16 Kardo'da kaldı. `billPrintedAt` kuyruğa ekleme saatidir. Başarılı
  baskıdan sonra gri gösterim POS-6 kapsamındadır.
- Veritabanı ve port isteyen e2e testleri aşağıdaki yönetici koşusuna kaldı.
  Git indeksine dokunulmadı. Aşağıdaki devir kaydı önceki birleşime aittir.

## Uygulama planı

1. **C·P3-01…04** (D3-1, 2, 5, 10) Bölüm sayacı ve turu, masa listesi, sıra ve arşiv, açık adisyon koruması, aksesuar şekli ve boyut tutamağını doğrula.
2. **C·P3-05, 06, 16, 17** (D3-3, 6, 13 ve Y-7'nin eşik ayarı) Özel renk, zaman tabanı, üç gelecek ayar ve uzun açık uyarısını denetle.
3. **C·P3-07…13** (D3-4, 7, 10) Yetki, masa seçimi, boş adisyon ve kira, ad verme, zorunlu kişi sayısı, çoklu adisyon ve kişisel sekmeyi doğrula. Ad alanının dokunmatik klavyesini tamamla.
4. **C·P3-14, 15** (D3-8, 11) Çok süreçli yayını, tükendi listesini, satış engelini ve hesap yalıtımını denetle.
5. **C·P3-18, 19** (D3-9) POS-7 ve POS-10c ile salonu birleştir. Dar ekranda tek çekmece, toplam ve dil seçimini birlikte sına.
6. **C·P3-01…19** (D3-12) Planla kodu karşılaştır, çizelgeyi kanıtla güncelle, testleri ve kalan işleri kaydet.

## Devir ve kapsam

`git log origin/main..HEAD` yedi kayıt gösterdi. `git diff origin/main...HEAD --stat`
ile devir öncesi fark 46 dosya, 2.646 ekleme ve 172 silmeydi. `28ac039` salon,
masa ve olay köprüsünü, `86c6541` belgeleri, `f51d2e8` menü ve renk testlerini,
`1718423` kroki yardımcısının ad düzeltmesini, `36b8e59` UTC düzeltmesini,
`80ab8d9` önceki birleşimi, `051b91f` uzun açık eşiğini getirdi.

Yöneticinin başlattığı birleşimin hedefi `6dd53d2`. `pos.parts.ts` tüm
denetleyicileri ve sağlayıcıları korur, sonuna tükendi yönetimi eklenir.
`posPanel.test.tsx` hem tükenen ürünleri hem paket, QR ve diğer menü
girdilerini sınar. `TerminalApp.tsx` ve `FloorScreen.tsx` POS-7 çağrıları,
POS-10c araçları, dil, sürüm uyarısı ve salon işlevlerini birlikte kullanır.
Plan ve çizelge zaten iki tarafın satırlarını içeriyordu. Güncel sayılar ilk
incelemeden ayrı yazıldı. Göç bandı `0860`, dalda var olan tek göç
`20270301000860_pos_3_renk_tabani`. Yeni göç gerekmedi. Olay köprüsü
önceki kayıtta kurulu `pg` paketini çalışma zamanı bağımlılığına aldı.

## Tamamlananlar ve kanıtlar

| Blok | Sonuç ve Kardo'ya göre fazlamız | Kanıt |
| --- | --- | --- |
| C·P3-01…03 | D3-1/5/10 ile başlık sayacı, üç adım, durumlu masa listesi, sürükleme, klavye, arşiv ve geri alma. Bu devirde bölüm, masa ve kroki üzerinden arşivleme açılışla aynı sıra kilidini kullanıyor. Arşivli bölümde sıra değişmiyor. | `AreaTables.tsx`, `floor-admin.service.ts`, `posSalonExtras.test.tsx`, `pos-salon-extras.e2e-spec.ts` |
| C·P3-04/05 | D3-2/3 ile daire aksesuar, boyut tutamağı, özel renk, dönüş ve çakışma denetimi. | `posFloor.test.tsx`, `posSalonExtras.test.tsx`, `salon-extras.spec.ts` |
| C·P3-06/07 | D3-6 ile üç pasif “Yakında” ayarı. Profil kalıtımı, yetki ve şube sınırı korunuyor. | `SettingsEditor.tsx`, `posSalonExtras.test.tsx`, `pos-profiles.e2e-spec.ts` |
| C·P3-08/09/10 | D3-4/7 ile Türkçe dokunmatik ad klavyesi, adın sonradan değişmesi, kişi zorunluluğu, sorusuz açılışta görünür hata ve üç dokunuş. POS-4 taşıma ve birleştirme korunuyor. Çağrı ve onay rozetleri aynı kartta. | `GuestNameField.tsx`, `TableDialogs.tsx`, `FloorScreen.tsx`, `PosSalonExtras.test.tsx`, `pos-merge-move.e2e-spec.ts` |
| C·P3-11…13 | Kira, devralma, çoklu adisyon ve “Benim masalarım” denetlendi. D3-10 ile `isMine` sınandı. Boş adisyon temizliği hesap ve şube içinde, satır kilidinden sonra da aynı koşulları arıyor. | `empty-ticket.ts`, `PosTables.test.tsx`, `PosSalonExtras.test.tsx`, `pos-lock.e2e-spec.ts`, `pos-salon-extras.e2e-spec.ts` |
| C·P3-14 | D3-11 ile PostgreSQL üzerinden yayın, yeniden bağlanma ve tazeleme. İki uygulamaya bağlı iki SSE istemcisi için tek teslim ve yalnız hedefe onay testi eklendi. | `salon-extras.spec.ts`, `pos-events-bridge.e2e-spec.ts`, `pos-stream.e2e-spec.ts` |
| C·P3-15 | D3-8 ile salonda ve satışta tükendi, panelden kaldırma, kalan adet, adisyon artışına 409. Bağlı seçenek ürün adıyla bulunuyor, bir işlem sürerken ikincisi kapalı. Elle yeniden işaretlemede kişi ve saat birlikte güncelleniyor. Şube saati panel ve terminalde aynı. | `StockOutDialog.tsx`, `PosStockOutsPage.tsx`, iki salon bileşen testi ve `pos-salon-extras.e2e-spec.ts` |
| C·P3-16/17 | D3-13 ve Y-7 ile renk tabanı, bölüm önceliği, 60–2880 dakika uyarı eşiği, ekran okuyucuya süre ve eşik bildirimi. Çoklu adisyonda yeni boş adisyon son siparişi gölgelemiyor. | `posFloor.ts`, `salon-extras.spec.ts`, `PosSalonExtras.test.tsx`, `pos-salon-extras.e2e-spec.ts` |
| C·P3-18/19 | D3-9 ile dar ekranda veya telefon profilinde tek çekmece, sayı, toplam, uyarı ve dil. Görsel ayarı ve POS-7 çağrısı bağlandı. Sipariş terminalinin ödeme kısıtı korunuyor. | `SaleScreen.tsx`, `RemoteApproval.test.tsx`, `PosSalonExtras.test.tsx`, `pos-profiles.e2e-spec.ts`, `pos-qr-order.e2e-spec.ts` |

D3-12 ile planda salon `/satis` içinde tarif edildi. Yerleşim kaydı, sıra ve
arşiv uçları, kilit alanları ve SSE anlatımı kodla eşleşiyor. [Çizelgede](pos-kardo-cizelge.md)
D3-4 klavyesi C·P3-10'u, POS-10c ve çekmece C·P3-19'u tamamladı. C·P3-16
için §6'daki fiş kuralı geçerli. Toplam 15 biz, 4 Kardo.

## Varsayımlar ve sonraki aşamalar

- D3-4 için çizelgedeki kendiliğinden iptal seçeneği kullanıldı. İlk dokunuş
  sunucuda masa kirası alır. Kira bırakılınca hemen, bağlantı kesilirse
  kira bitiminden ve açılıştan en az 60 saniye geçmesinden sonraki ilk
  salon okumasında iptal edilir. Ad, kişi, müşteri bağı, not, kalem geçmişi,
  satış, ödeme, hesap isteği veya dış sipariş varsa bu kurala girmez.
  POS-4 taslaklarının kayda geçmesi korunur.
- Bekleyen onay rozeti yalnız oturumun mevcut talep listesine dayanır.
  Yeni onay ucu veya yetki eklenmedi. Durum değişince rozet kalkar.
- Salon, ad alanında kendi Türkçe tuşlarını sunar. D1a genel klavyeyi
  getirince seçim aralığı, Türkçe harfler ve 60 karakter sınırı korunmalı.
- Kalan adet elle konan şube sayacıdır. Haftalık günlük limit A·S-06 işidir.
  Şube saati için terminal paketi ve panel yanıtındaki saat dilimi kullanılır.
- Hesap sınırı için ikinci hesap ve kendi terminaliyle yabancı plan, sıralama,
  arşiv, renk, tükendi listesi ve silme ile boş adisyon temizliği sınanır.
  Ham SQL kilitleri hesapla sınırlı, diğer sorgular hesap bağlamındadır.

## Doğrulama

Birleşen şemaya göre kurulu Prisma istemcisi çevrimdışı yeniden üretildi.
İlk tür denetiminde eksik görünen POS-7 alanları bu şekilde düzeldi.
İlk web koşusunda kartın erişilebilir adındaki sıralama bozulmuştu. Yeni
bilgiler eski sıranın sonuna taşındı. Yeni rozet testindeki eksik `act`
içe aktarımı da düzeltildi. Eski testler korunarak son koşular geçti.

| Denetim | Sonuç |
| --- | --- |
| API, POS birimleri ve hesap süzgeci | 15 dosya, 161 test geçti |
| API, port açmayan birimler | 99 dosya, 861 test geçti. Önceki 161 bu sayıya dahil. |
| Web, UTC | 128 dosya, 1.250 test geçti |
| İki salon dosyası, Europe/Istanbul | 40 test geçti |
| `npm run typecheck` | API ve web geçti |
| `npm run build -w apps/web` | Geçti. Vite ortak kütüphaneler paketinin 540,31 kB olduğunu bildirdi. |
| `git diff --check MERGE_HEAD` ve işaret taraması | Boşluk hatası ve çakışma işareti yok |

```sh
export npm_config_offline=true
export NODE_OPTIONS=--max-old-space-size=4096
PRISMA_GENERATE_SKIP_AUTOINSTALL=1 CHECKPOINT_DISABLE=1 npm run prisma:generate -w apps/api
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/*.spec.ts src/pos/*/*.spec.ts src/db/tenant-filter.spec.ts)
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --testPathIgnorePatterns='observability/error-reporter.spec.ts')
(cd apps/web && TZ=UTC npx vitest run --maxWorkers=4)
(cd apps/web && TZ=Europe/Istanbul npx vitest run src/pages/pos/PosSalonExtras.test.tsx src/pages/panel/pos/posSalonExtras.test.tsx)
npm run typecheck
npm run build -w apps/web
```

### Yöneticinin veritabanı koşusu

Ayrı PostgreSQL test sunucusunun `TEST_ADMIN_URL` değeri tanımlı olmalı.
`POS_EVENTS_BRIDGE` kapalı olmamalı. Köprü için test dışı bir bağlantı
kullanılmamalı. İlk komut bu dalın üç e2e dosyasını, ikinci komut tüm
POS e2e dosyalarını kapsar.

```sh
(cd apps/api && TZ=UTC npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-salon-extras.e2e-spec.ts test/pos-events-bridge.e2e-spec.ts test/pos-stream.e2e-spec.ts)
(cd apps/api && TZ=UTC npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-*.e2e-spec.ts)
```

## Yapılmayanlar

- **C·P3-06, 09, 16, 18** Kardo'da kaldı. Ödeme sonrası adisyonu kapatma
  POS-5, zil numarası, yazdırma sonrası beş dakika gri, müşteri ekranı,
  mutfak ekranı, yazıcı ve sipariş zili POS-6, para çekmecesi POS-6/8,
  ÖKC bağlantısı ve rozeti POS-9, kiosk POS-10 sonrasına ait. Bu işlerde
  mevcut rol, köprü seçimi ve pasif ayarlar bırakıldı. Gerçek cihaz ve
  dış servis kullanılmadı.
- **C·P3-17** için panel dikkat listesi ve ikram uyarısı POS-8'de. Genel
  satış klavyesi ve günlük satış limiti A·S-06, çevrimdışı kuyruk POS-10a
  kapsamında. Diğer dalların işlerine girilmedi.
- Veritabanı ve port gerektiren e2e, yerel sunucu açan
  `observability/error-reporter.spec.ts` ve çalışan uygulamada görsel
  denetim bu oturumda koşulmadı. İki uygulama testi ayrı bağlantı ve
  port kullanır, ayrı işletim sistemi süreçleriyle saha testi yapılmadı.
  Tam API kapısı ve ana dalla karşılaştırma yönetici koşusunu bekliyor.
- Birleşim sonradan ilerleyen `origin/main` kaydına (`8b010dd`, POS-4b)
  taşınmadı. `git add` yapılmadığından dört çözüm çalışma ağacında,
  dizinde hâlâ `UU`. Yeni dosyalar `salon-extras.spec.ts`,
  `GuestNameField.tsx` ve bu belge. Commit, gönderim ve dağıtım yapılmadı.
