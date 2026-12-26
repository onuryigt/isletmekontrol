# POS-5: Ödeme, hesap bölme, iade

## Sekiz noktada birleşim denetimi için uygulama planı

1. D·E7, D·S4 kapsamında kampanya seçimini, ilk canlı ödemede fiyatın korunmasını, indirim tavanını ve fazla ödemeyi denetle.
2. D·E7…9 kapsamında kampanya yanıtını, mutfak komutlarını ve kart işlemlerinin iki ayrı veritabanı işlemine ayrıldığını sına.
3. D·E1…7, D·E9 için çoklu fiyat değişikliği, sadakat, iptal ve birleştirme korumalarını sına.
4. D·S1…4, D·P12…15 için satış kaydında ikramı, sadakati, KDV'yi ve kupon bilgisini karşılaştır.
5. D·P2, D·A1 için terminalde şube kuralını, cari ayarını ve ödeme sebeplerini denetle.
6. D·P12…15, D·S3 için sağlayıcı ve denetleyici kayıtları ile rapor yolu önceliğini sına.
7. A·S-12/13, D·E7…9 için marş uyarısını ve kısayollar dahil ödeme biçimini sına.
8. D·P2, D·A1, D·E7 için şema ve göçleri karşılaştır, Ödeme sekmesiyle kaydedilmemiş kural değişikliklerini birlikte sına.

### Denetim sonucu ve varsayımlar

Çalışma ağacındaki `d379052` ile `origin/pos/05-odeme-mac` aynı kayıttı.
Karşılaştırmada ilk yazarın yerel `origin/pos/05-odeme` kaydı (`d0990ab`)
ve göçler için `origin/main` (`eebaef0`) kullanıldı. Satırlar bu denetim sonrasına aittir.

| Nokta | Sonuç ve kanıt | Test |
| --- | --- | --- |
| 1 | Sağlam. `tickets.service.ts:1349–1360` güncel ödeme satırlarına bakar. Canlı ödeme yoksa seçili kampanyalar değerlendirilir. Ortak `pricing.ts:205–212` hesabı indirim tavanını korur. Ödenen ve bekleyen toplamı bir kuruş aşarsa 409 `TICKET_OVERPAID` döner. | `tickets-payment.spec.ts:68–99` |
| 2 | Düzeltildi. `tickets.service.ts:644–656` yinelenen komutu ayırır, çekim, iptal ve iadeye kampanya yanıtından önce bakar. Çekim işlem dışında, sonucu ikinci işlemdedir (`:667–722`). `apply` varsayılan kuyruğu ve iki ayrı komut dalını korur (`:1127,1172–1179`). | `tickets-payment.spec.ts:68–87,109–153` |
| 3 | Düzeltildi. `ticket-ops.ts:621` plan öncesinde **seçilen her kalemi** denetler. Fiyatı zaten aynı olan kısmen ödenmiş bir kalem de tüm isteği 409 `LINE_PAID` ile durdurur. Sadakatle elle indirim 422 alır. İptal ve birleşimin iki tarafı yalnız canlı ödemeyle engellenir (`:531–532,664,723,1067–1070`). | `tickets-payment.spec.ts:167–193`, `pos-payments.e2e-spec.ts:117` |
| 4 | Sağlam. `mirror.ts:104–109,164–205` ödenmez ve personel puanını ikrama, sadakati indirime yazar. Net tutar ve KDV düşer, kupon adı ve sebebi kalır. | `mirror.spec.ts:164–177` |
| 5 | Sağlam. `ops-admin.service.ts:601–632,683–693` cari ayarını, yerinde onaycıyı, şubeye özel kuralı ve ortak silme/düzeltme sebeplerini birlikte döndürür. | `pos5-registration.spec.ts:13` |
| 6 | Sağlam. `pos.parts.ts:52–63` kart sağlayıcısını, servisleri ve denetleyicileri kaydeder. Özel raporlar `panel-tickets.controller.ts:121` genel yolundan önce gelir. | `pos5-registration.spec.ts:48` |
| 7 | Bilinçli farklı. D1a, `payQuick` ve `payScreen` yerine `quickPay` ve `showPayment` kullanır. Düğmeler ve tuşlar aynı marş denetiminden geçer (`SaleScreen.tsx:721,979–982,1005–1013,1162–1177`). `usePayments.tsx:176–180,228,358,460` ödeme biçimini gönderir ve pencereye seçilen adımı verir. | `PosD1a.test.tsx:397,426,693–696`, `PaymentScreen.test.tsx:281,315,362,453,512,539` |
| 8 | Düzeltildi. Ödeme sekmesi ortak `setRulesDirty` durumunu kullanır (`PosOpsRulesPage.tsx:94–97,159`). `schema.prisma:7451–7579,7581–7670,7716` iki karşılaştırma kaydındaki adisyon ve kalem alanlarını koruyor. Ana dalın tüm göçleri ve ayrıca POS-5'in `0700` ve `0710` göçleri var. | `posPayments.test.tsx:129`, `pos-payments.e2e-spec.ts:190` |

**Sonraki aşamalar.** Bugün ürün ekleme kart işi üretmiyor. İki sonucun
birlikte geldiği durum birim testinde oluşturuldu. Kart işi varsa önce
sonuçlandırılmalı. Canlı ödeme varken yeni kampanya önerilmemeli.
`0700` göçüne hızlı ödeme ve kısayol sütunlarını geri eklemeyin.
D1a bunları `0800` göçünde oluşturuyor. Yeni göç gerekmedi, bant
`pos-devir.md:102` içinde kayıtlı.

**Kardo'ya göre görünür fazlamız.** Kasiyer bekleyen marş için işlem
seçeneklerini ve kısmi ödemeden sonra güncel kalanı görür. Kapanışta
kuruş farkı denetlenir. Bu denetim çizelgedeki sayfa oylarını değiştirmedi.

### Yerel doğrulama

Node 22 ile API ve web tür denetimi geçti. POS birim testlerinde 41 dosyada
357 test, ilgili web koşusunda 6 dosyada 133 test geçti. Web koşusunda
`PosTicketOps.test.tsx` içinde React `act` uyarıları görüldü.

```sh
npm run typecheck
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/pos/')
(cd apps/web && npx --offline vitest run src/pages/pos/PosD1a.test.tsx src/pages/pos/payment/ src/pages/panel/pos/posPayments.test.tsx src/pages/panel/pos/posOps.test.tsx src/pages/pos/PosTicketOps.test.tsx --maxWorkers=3)
git diff --check
```

### Yapılmayanlar

- PostgreSQL ve port gerektiren e2e koşusu yöneticiye bırakıldı. `pos-payments.e2e-spec.ts` içinde başka hesabın yöntemiyle ödeme, toplu fiyat değişikliğinde işlemin geri çevrilmesi ve göç alanlarının birlikte okunması sınanıyor. Yönetici, test kümesinin `TEST_ADMIN_URL` değişkeni tanımlıyken aşağıdaki komutu çalıştırabilir.
- Gerçek terminal ve dış hizmet kullanılmadı. Cihazda doğrulama için gerçek sürücü, cihaz erişimi ve sağlayıcı bilgileri gerekir. Bu denetimde mevcut sahte sürücü kullanıldı.

```sh
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects db --testPathPattern='test/pos-')
```

## D1 birleşimi için uygulama planı

1. A·P-87/88 ve D·A1 için yöntem sırasını, kısayol tekilliğini, arşivi ve ödeme ayarlarını birleştir.
2. A·S-12…14, D·E7…10 için hızlı ve parçalı ödemeyi, onayı, cihaz sonucunu ve ödeme sonrası yönlendirmeyi birlikte sına.
3. A·S-03/11 ve D·S1…4 için cari menüsünü, geçmişte ödenen tutarı ve yetkili yeniden açmayı bağla.
4. D·E1…6 ve C·P3-17 için ödenmiş adedi, günlük sınırı, ciro dışı ürünleri ve masa ayarlarını koru.
5. Çizelge ve göç bantlarını karşılaştır. Tür denetimlerini, POS birim ve bileşen testlerini çalıştır.

## D1 birleşimi sonucu

- A·P-87/88 ve D·A1 için panel ve satış paketi aynı sırayı kullanır.
  Sıralama isteği hesap, işletme, yetki ve yöntemleri doğrular.
  `pos.payment_methods_reordered` kaydında sayı ve yeni sıra bulunur.
  Arşivden dönüşte de kısayol tekilliği denetlenir.
- A·S-12…14 ve D·E7…10 için hızlı ödeme ve tuşlar aynı POS-5 komutuna gider.
  Kısmi nakit sonrası F9 yalnız kalanı ister. Bekleyen cihaz sonucu adisyonu
  kapatmaz. Onay açıksa hızlı yöntemde de sorulur. Marş, nakit hesaplayıcı,
  terminal rolü ve ödeme sonrası PIN veya masa seçimi korunur.
- A·S-03/11 ve D·S1…4 için cari menüsü ve geçmiş bağlandı. Silinen, başarısız
  ve bekleyen ödemeler tahsilata eklenmez. Cihazda iptali beklenen tutar
  sonuç gelene kadar sayılır. Bahşiş ve iadeler ayrıca görünür. Gerekçeli
  yeniden açma ve iade POS-5 komutlarını, kopya fiş POS-6 kuyruğunu kullanır.
  Kardo'ya göre fazlamız, adreste saklanan süzgeçler, ödeme farkı ve yetki
  denetimiyle birlikte geçmişten işlem yapabilmek.
- D·E1…6 ve C·P3-17 kapsamında ödenmiş kalem koruması ile günlük sınır,
  ciro dışı ürünler ve masa ayarları birlikte korunur.

### Varsayımlar ve devir

D1a önce gireceği için `fast_payment` ve `shortcut` sütunlarını yalnız
`0800` göçü ekler. Yeni göç yok. POS-5'in `0700` göçünün henüz uygulanmadığı
varsayıldı. Önceki sürüm uygulanmış bir ortam varsa geçişten önce göç özetini
ve `shortcut_key` verisini kontrol edin. İki API adı aynı sütuna bağlıdır.
F7 ödeme ekranına ayrıldı. Eski F7 ataması düzenlenirken panel uyarır,
kaydedilirse seçilen yeni tuşu yazar veya atamayı kaldırır.

Ödeme onayının varsayılanı POS-5'teki gibi kapalıdır. Açık ayar hızlı
ödemeye de uygulanır. Eski pakette ayarlar ve yöntem bayrakları yoksa
F9 kart penceresini açar. Hızlı düğmeler işaretli yöntemleri gösterir.
Tüm kullanılabilir yöntemlere F7 ile ulaşılır.

### D1 birleşimi için denetim

```sh
PRISMA_GENERATE_SKIP_AUTOINSTALL=1 CHECKPOINT_DISABLE=1 npm run prisma:generate -w apps/api
npm run typecheck
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/pos/')
(cd apps/web && npx --offline vitest run src/pages/pos/ src/pages/panel/pos/ src/lib/pos src/pages/panel/receipts.test.tsx src/pages/staff/myStaffPoints.test.tsx --maxWorkers=3)
```

Prisma istemcisi üretildi. API ve web tür denetimleri geçti. API'de 39 dosyada
335 birim testi, web'de 36 dosyada 565 test geçti. Çakışma işareti taraması
ve `git diff --check` temiz. Git dizininde çözüm işaretleme yöneticiye bırakıldı.

### Birleşimde çözülen dosyalar

- `apps/api/src/pos/` `payment-methods.service.ts`, `pos.dto.ts`, `pos.parts.ts`, `settings.ts`, `tickets.service.ts`
- `apps/api/test/` `pos-catalog-extras.e2e-spec.ts`
- `apps/web/src/lib/` `posFloor.ts`, `posPanel.ts`
- `apps/web/src/pages/panel/pos/` `PosPaymentMethodsPage.tsx`, `SettingsEditor.tsx`, `posPanel.test.tsx`, `settingsLayers.ts`
- `apps/web/src/pages/pos/` `PaymentDialog.tsx`, `SaleScreen.tsx`, `TicketPanel.tsx`, `TopBar.tsx`
- `docs/` `pos-devir.md`, `pos-kardo-cizelge.md`

### Bağlantı, test ve belge için ayrıca değişen dosyalar

- `apps/api/prisma/` `schema.prisma`
- `apps/api/prisma/migrations/20270301000700_pos_5_odeme/` `migration.sql`
- `apps/api/src/pos/` `d1a.controller.ts`, `d1a.spec.ts`, `payments.ts`, `pos.controller.ts`, `receipts.service.ts`
- `apps/api/test/` `pos-d1a.e2e-spec.ts`
- `apps/web/src/lib/` `posD1a.ts`, `posPayments.ts`
- `apps/web/src/pages/panel/pos/` `posPaymentOrder.test.tsx`, `posPayments.test.tsx`, `posSalonExtras.test.tsx`
- `apps/web/src/pages/pos/` `HistoryScreen.tsx`, `PosD1a.test.tsx`, `TerminalApp.tsx`
- `apps/web/src/pages/pos/payment/` `PaymentScreen.test.tsx`, `paymentModel.ts`, `usePayments.tsx`
- `docs/` `pos-5.md`, `pos-d1a.md`, `pos-plan.md`

## Ana dal birleşimi için uygulama planı

1. D·P2, D·S7, D·A1 ve A·P-87 için iki dalın şema, yetki, onay, ayar ve menü kayıtlarını birleştir.
2. D·P3–P7, D·E1–E6 için kuponu, kampanyayı, indirim tavanını ve geri almayı ödenmiş kalem korumasıyla birlikte doğrula.
3. A·S-12/13, D·E7–E10 ve D·S1–S4 için net tutarı, bölmeyi, bahşişi, iadeyi ve satış kaydını kuruş bazında sına.
4. E·P-02/07, E·S-01–03, D·E7/9 ve D·P14 için marş, fiş, çekmece, müşteri ekranı ve paket tahsilatının bağlantılarını incele. Güvenle bağlananları bileşen ve API testleriyle doğrula.
5. İki dalın çizelge kayıtlarını koru, tür denetimlerini ve yerel testleri çalıştır. Veritabanı koşusunu yöneticiye bırak.

- **Plan:** `docs/pos-plan.md`, POS-5 bölümü (kapsam, "Kardo karşılaştırması ekleri", `K pos/10` ekleri, "REA ve kod incelemesi ekleri").
- **Önceki aşama:** `docs/pos-4.md`. POS-4'ün "POS-5 için notlar" bölümü uygulandı (toplam `pricingOf(t).total`, ödenmiş adisyon koruması, `PAYMENT_DELETE` ve `REFUND` kuralları `gate()` ile, bölmede `PricedLine.net`).
- **Kardo kayıtları yeniden okundu:**
  - `kardo-canli-inceleme` dalında `docs/kardo-inceleme/kod/B-odeme.md` (§1.3 bölme, §1.4 ödeme biçimleri, §1.9 kart ve QR bekleme, §7.1 cari tahsilat, §7.4 sadakat), `kod/F` (personel QR alımı), `pos/16` (ayarlar);
  - `docs/pos-kardo-cizelge.md` POS-5 blokları (A·S-12, A·S-13, A·P-87, D·P2, D·P8–P15, D·S1–S4, D·S7, D·A1, D·E7–E10) ve §3.2, §6, §7'deki POS-5 satırları.
- **Dal:** `pos/05-odeme`. Göçler `20270301000700_pos_5_odeme`, `20270301000710_pos_5_qr_payload`.

Çizelgenin POS-5 sonrası oylaması `docs/pos-kardo-cizelge.md` §9'da.

## Ana dal birleşimi

22 dosyadaki çakışmalar çalışma ağacında çözüldü. Git dizininde yönetici
çözümleri ekleyene kadar bu yollar `U` görünür. Yeni göç yok. POS-5'in
`0700` ve `0710` göçleri POS-4b ve POS-6 göçleriyle birlikte kullanılacak.

- **POS-4b ve POS-5.** Kupon, elle seçilen kampanya, kalem ve adisyon
  indirim tavanları ödeme, sadakat, fiş ve müşteri ekranında aynı
  `priceOf` hesabından geçer. İlk geçerli veya bekleyen ödemeyle kampanya
  seçimi donar. Tüm ödemeler silinir veya reddedilirse açık adisyonda
  yeniden hesaplanır. Toplu fiyat, taşıma ve geri alma da ödenmiş adedi korur.
  Kalem payı binde bir adet üzerinden en yakın kuruşa yuvarlanır. Eşit
  bölmede sıradaki pay aşağı yuvarlanır, son kişi kalanı öder. İadede
  önceki iadeler düşülür. Bahşiş, ödenmez ve personel puanı iade edilebilir
  ürün tahsilatına girmez.
- **POS-6.** Bekleyen marşta kasiyer gönderme, atlama veya iptal yolunu
  seçer. Sunucu `PAY` ve `CLOSE` komutlarını marş sonuçlanana kadar reddeder.
  Ödeme ile kayda geçen taslak mutfağa tek kez gönderilir. Kart sonucunu
  beklerken sipariş kaydı korunur. Kapanış fişi yalnız `PAID` durumunda,
  masa veya hızlı satışın yazıcı kuralına göre çıkar. Çekmece için pozitif
  tutar, başarılı ödeme ve yöntemde `openDrawer` gerekir. Bekleyen çekimi
  başka personel veya terminal yokladığında çekmece açılmaz. Aynı ödeme
  kimliği tekrar açmaz. Kasa ve müşteri ekranı banka karekodunun
  sunucudaki 60 saniyelik süresini kullanır. Bekleyen tutar kalandan düşer.
- **POS-7.** Teslimde doğrulanan nakit, kart ve çevrimiçi tahsilat,
  adisyon kilidi altında aynı işlemde `source=DELIVERY` ile kaydedilir.
  Şube yetkisi, terminal rolü, tek tahsilat ve net toplam kontrol edilir.
  Teslim açık bir kapatma emri sayıldı. Çevrimiçi ödeme ve kapıda kart
  kasada tekrar çekilmez. Kanal için tanımlanmış tek bir yöntem olmadığından
  `paymentMethodId` boş kalır. Dış doğrulama sürücüsü sahtedir.
- **Görünür fazlamız.** Ödeme öncesi bekleyen marş için doğrudan işlem
  seçenekleri, indirimli kalemin kuruşu kuruşuna ödeme ve iade ön izlemesi,
  müşteri ekranında süreli karekod ve güncel kalan birlikte çalışır.
  Çizelgedeki §8 ve §9 ayrı oylamalardır. Birleşik sürümde eksik maddesi
  olan bloklar için yeni bir kazanım yazılmadı.

### Birleşim denetimi

Yerelde API tür denetimi geçti. Web tür denetiminde macOS'taki
`FloorDesigner.tsx` ve `floorDesigner.ts` ad çakışması kaldı.
API'de port isteyen `observability/error-reporter.spec.ts` dışındaki 120
dosyada 1.012 test, web'de `posFloor.test.tsx` hariç seçilen 21 dosyada
355 test geçti. Son çekmece değişikliğinden sonra POS, yetki, modül,
hesap süzgeci ve demo grubundaki 369 birim testi yeniden geçti.

- `promotions.spec.ts`, `split.spec.ts` ve `mirror.spec.ts` kupon, tavan,
  servis, tartılı ürün, bölme, bahşiş, iade ve satış kaydı tutarlarını sınar.
  `demo-pos.spec.ts` ödeme yöntemleriyle politika yanıtlarını taklit eder.
  PIN'den sonra hem işlem hem ödeme onaylarının yazılmasını denetler.
- `PaymentScreen.test.tsx` ve `paymentModel.test.ts` marş, hızlı ödeme,
  kalem payı, iade ve karekod süresini kapsar.
- Veritabanı gereken birleşim testleri `apps/api/test` altında
  `pos-payments`, `pos-payment-concurrency`, `pos-kitchen-isolation`,
  `pos-display` ve `pos-delivery` dosyalarındadır. Başka hesaptan ödeme,
  ekrana yansıtma ve teslim denemeleri de sınanır. Yönetici, ayrı test
  veritabanı için `TEST_ADMIN_URL` tanımladıktan sonra POS grubunu çalıştırır.

```sh
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects db --testPathPattern='test/pos-.*[.]e2e-spec[.]ts$')
```

### Test sitesinde deneme

1. Test kasasında `/satis` yolunu aç, ödeme yetkili personelin PIN'iyle gir.
2. Masalar'dan boş masa seç, kişi sayısını gir, bir üründen üç adet ekle.
3. Varsa kuponu ve tavanlı indirimi uygula. Siparişi kaydet. Bekleyen
   marş varsa F7 ile uyarıyı gör, marşı gönder veya atla.
4. **Böl / diğer** (F7) ile 1/2 seç, **Nakit** ve Enter ile ilk payı al.
   Ödenen ile kalanın toplamı indirimli tutarı vermeli. Masa açık kalmalı.
5. Kalanı nakit veya sahte kart ile al. Otomatik kapanış kapalıysa
   **Adisyonu kapat** seç. Kalan sıfır, masa ayara göre boş veya temizlenecek
   olmalı. Panelde tek satış, iki tahsilat ve ayar açıksa tek kapanış fişi olmalı.

## Kapsam ve kabul ölçütleri

Plandaki kabul ölçütleri ve kodda nerede karşılandıkları:

| Kabul ölçütü | Kod | Test |
| --- | --- | --- |
| Kuruş kaybı olmadan bölme; kalan kuruş son kişide | `apps/api/src/pos/split.ts` `equalShare`, `equalShares`; `payments.ts` `pay` (SPLIT) | `split.spec.ts` (özellik), e2e `pos-split` |
| 1000 ₺ / 3 kişi → 333,33 + 333,33 + 333,34 | `split.ts` `equalShare` | `split.spec.ts`, `pos-split`, web `paymentModel.test.ts` |
| 1/n'de 1 ya da 1000 kişi reddedilir | `split.ts` `isValidSplitParts`; `payments.ts` `setSplit` (400 `POS_SPLIT_INVALID`) | `pos-split`, `PaymentScreen.test.tsx` |
| Geçmeyen kart ödemesi fişi kapatmaz, ciroya girmez | `payments.ts` `applyChargeResult`, `finishTotals`; `mirror.ts` (`state: FAILED`) | `pos-payment-concurrency` |
| İade stoğu ve sadakati geri alır | `payments.ts` `refund`, `writeReturnSale`, `reverseLoyaltyEarn` | `pos-refund`, `pos-loyalty-pay` |
| Cari ödemede cari bakiyesi değişir | `accounts.ts` `prepareAccountPayment`, `reverseAccountPayment` | `pos-account-limit` |
| Limiti dolan cariye ödeme `422 ACCOUNT_LIMIT` | `accounts.ts` `limitCheck`, `prepareAccountPayment` | `pos-account-limit`, `pos5-kinds.spec.ts` |
| Ödenmez ile kapanan adisyon ciroda 0, ikram raporunda liste değeriyle | `payments.ts` `pay` (UNPAID); `mirror.ts` ödeme payı (`treat`, "Ödenmez") | `pos-unpaid` |
| Puanla ödemede puan düşer, silmede ve iadede geri gelir | `loyalty-pay.ts` `prepareLoyaltyPayment`, `reverseLoyaltyPayment` | `pos-loyalty-pay` |
| 0,01 ₺ eksik ödemeyle kapatma `409 TICKET_UNBALANCED` | `payments.ts` `closeCommand` | `pos-balance-guard` |
| 38. aşamanın "tutar hatalı" listesi POS satışlarında boş | `payments.ts` (eşitlik), `pos-hub/reconcile.ts` (servis ücreti satıra eklenir); sayaç `payment-reports.service.ts` `mismatch` | `pos-payments`, `pos-payment-reports` |
| Ödenmiş kalemi kaldırma `409 LINE_PAID` | `ticket-ops.ts` `paidGuard`; `split.ts` `itemShares` | `pos-payments`, `pos-panel-tickets` |
| Kısmi ödemeden sonra kalan her terminalde aynı | `tickets.service.ts` `ticketView` (`remaining` sunucuda), `ticket` olayı | `pos-payments` |
| Taslak kalemli adisyonda ödeme yok, neden görünür | `payments.ts` `settleDrafts` (`payRequiresSaved` açıkken 409 `POS_DRAFT_LINES`); web `usePayments.tsx` `blocked` | `pos-payments` |
| Hızlı ödeme kalanın tamamını tek istekte kapatır, adisyon yüklenmeden tetiklenmez | `usePayments.tsx` `quick`; `paymentModel.ts` `fastMethods`, `fKeyMap` | `PaymentScreen.test.tsx` (F-tuşu) |
| İndirimli ve servisli adisyonda tam ödeme "kısmi" sayılmaz | `payments.ts` `pay` (FULL: kalem gönderilmez) | `pos-payments`, `split.spec.ts` |
| Nakitte alınan ve para üstü kayıtta; eksik nakit uyarı ister | `payments.ts` `pay` (`tendered`, `change`); `PaymentDialog.tsx` | `pos-payments`, `PaymentScreen.test.tsx` |
| 90 sn sonra "Kapat" ödemeyi iptal etmez, ödeme bekleyende kalır | `TerminalWait.tsx`; `tickets.service.ts` `pendingPayments` | `PaymentScreen.test.tsx`, `pos-payment-concurrency` |
| Yeniden açma kural açıkken onaysız yapılamaz | `payments.ts` `reopen` (`gate`, işlem `REOPEN`) | `pos-payment-concurrency`, `pos-panel-tickets` |
| Cari ekranına yetkisiz giriş `403` | `accounts.service.ts` (`POS_ACCOUNT_MANAGE`) | `pos-account-limit` |
| İstemcinin cihaz doğrulamasını atlama alanı reddedilir | `payments.ts` `pay` (400 `POS_SKIP_VALIDATION_REJECTED`) | `pos-payments` |
| Panelden ödeme ekleme, kapatma, kalem kaldırma; kasa kapanışı onaylıysa `409 CLOSING_LOCKED` | `panel-tickets.service.ts` `addPayment`, `close`, `removeLine`, `restoreLine` | `pos-panel-tickets` |

Bekleyen marş şartı ana dal birleşiminde POS-6 ile bağlandı.

## Ne yapıldı

### Veri modeli (`schema.prisma`, göç `20270301000700_pos_5_odeme`)

`PosTicketPayment` genişledi:
- durum `status`: `PENDING`, `SUCCESS`, `FAILED`, `VOIDED`, `PENDING_DEVICE_VOID`;
- biçim `mode` (FULL, AMOUNT, ITEMS, SPLIT), `splitPart`, `splitOf`, `splitLabel`, kalem payları `lineShares`;
- bahşiş `tip`, alınan `tendered`, para üstü `change`;
- terminal künyesi: `provider`, `source` (TERMINAL, QR, ECR, MANUAL, PANEL), `terminalTxId`, `bankName`, `authCode`, `referenceNo`, `cardLast4`, `requestedAt`, `settledAt`, `failureCode`, `failureMessage`;
- tür alanları: `partyId`, `loyaltyMemberId`, `loyaltyTxId`, `staffMembershipId`, `staffName`, `allocation` (kalemlere pay);
- silme ve düzeltme izi: `voidedAt`, `voidedByName`, `voidReason`, `voidNote`, `approvalId`, `edits`, `refundedAmount`, `reason`, `note`.

`PosTicket`: `tipTotal`, `pendingTotal`, `refundedTotal`, `split` (JSON: 1/n ya da parçalar), `reopenCount`, `reopenedAt`, `partyId`.

`PosTicketLine`: `paidQuantity`, `paidAmount`, `refundedQuantity`.

`PosPaymentMethod`: `provider`, `fastPayment`, `shortcut` (API ayrıca `shortcutKey` döndürür, işletmede tekil), `loyaltyAllowed`, `allowTip`.

`LedgerParty`: `posAccount`, `allowNegative`, `creditLimit`.

`PosOpsPolicy`: `accountsEnabled`, `excludeAccountFromAvg`, `excludeTreatFromAvg`, `tipDistribution` (TAKER, WAITER, POOL), `branchStaffPoints`, `staffNoFreeExtras`.

`PosMenuItem.staffAllowed`, `PosMenuItem.staffPoints`, `PosMenuItemPrice.staffPoints` (şube puanı).

`SalePaymentMethod` enum'una MOBILE, ACCOUNT, LOYALTY, UNPAID, STAFF_POINTS eklendi.

Yeni tablolar (hepsi RLS'li, `src/db/tenant-filter.ts`'te):

| Tablo | İş |
| --- | --- |
| `pos_refunds` (`PosRefund`) | İade belgesi: sıra, tam/kısmi, kalemler, tutar, ödeme dağılımı, stoğa alma, sebep, onay, satış kaydı bağı. Satış kaydı bağlandıktan sonra değiştirilemez (tetikleyici). |
| `pos_account_entries` (`PosAccountEntry`) | Cari hareketi: harcama (eksi), tahsilat (artı), düzeltme; fişe bağlı; geri alma `reversedAt`. |
| `pos_staff_points` (`PosStaffPoints`) | Personel cüzdanı: biriken puan, günlük puan, bugün harcanan. |
| `pos_staff_point_txs` (`PosStaffPointTx`) | Puan hareketi (harcama, yükleme, düzeltme). |
| `pos_staff_point_logs` (`PosStaffPointLog`) | Ürün puanı değişikliği geçmişi (kim, ne zaman, eski/yeni). |
| `pos_staff_purchases` (`PosStaffPurchase`) | QR'la personel alımı isteği; tek kullanımlık belirteç özeti, 5 dk ömür. |

Göç `20270301000710_pos_5_qr_payload`: `pos_ticket_payments.qr_payload` (banka QR içeriği).

Göç hazır rollere yeni yetkileri de yazar (aşağıda "Yetkiler"). `POS_SELL` olan her role `POS_TAKE_PAYMENT` verilir; bugünkü davranış değişmez.

### Komutlar (`POST /pos/tickets/:id/commands`)

Komutlar `tickets.service.ts` `apply` içinde kira, sürüm ve terminal rolü denetiminden geçer, sonra `payments.ts` `runPayment`'a gider.

| Komut | Ne yapar | Onay kuralı |
| --- | --- | --- |
| `PAY` | Parçalı ödeme. Biçim `mode`: FULL (kalanın tamamı), AMOUNT (serbest tutar ≤ kalan), ITEMS (kalem + adet), SPLIT (süren bölmenin sıradaki payı). Alanlar: `paymentMethodId`, `amount`, `tendered`, `tip`, `lines`, `partyId`, `staffMembershipId` + `staffPin`, `loyaltyCode`, `reason`. | — (ödenmez: yetki) |
| `SET_SPLIT` | `{mode: EQUAL, parts}` (2–999) ya da `{mode: ITEMS, groups: [{label, lines}]}`; `null` bölmeyi bitirir. | — |
| `CLOSE` | `autoCloseOnPaid` kapalıyken tutar eşitliğiyle kapatır. | — |
| `PAYMENT_VOID` | Ödemeyi siler (yalnız açık adisyonda, sebep zorunlu). Kartlıda cihazda iptal. | `PAYMENT_DELETE` |
| `PAYMENT_EDIT` | Ödemenin yöntemini düzeltir (aynı tutar). | `PAYMENT_EDIT` |
| `REOPEN` | Ödenmiş adisyonu yeniden açar (sebep zorunlu). | `REOPEN` |
| `PAYMENT_RETURN` | Açık adisyonda kasası sayılmış ödemeyi iade eder (sebep zorunlu); bkz. `docs/pos-8.md` "Açık adisyonda ödeme iadesi". | `REFUND` |
| `REFUND` | Ödenmiş adisyonda tam ya da kısmi iade (`lines` boş = tam). `restock` varsayılan açık. | `REFUND` |

Ödenmiş (PAID) adisyonda yalnız `REOPEN`, `REFUND` ve `PAYMENT_EDIT` çalışır (`PAID_TICKET_COMMANDS`).

### Uçlar

**Satış ekranı** (cihaz belirteci + personel oturumu):

| Uç | İş | Dosya |
| --- | --- | --- |
| `POST /pos/tickets/:id/refund-preview` | İadeden önce tutar, servis payı ve ödemelere dağılım (yazmaz) | `pos.controller.ts`, `tickets.service.ts` `refundPreview` |
| `POST /pos/tickets/:id/payments/:paymentId/check` | Bekleyen ödemeyi yokla ("Kontrol et"; QR'da 60 sn zaman aşımı) | `pos.controller.ts`, `tickets.service.ts` `checkPayment` |
| `POST /pos/tickets/:id/payments/:paymentId/cancel` | Bekleyen ödemeyi iptal et (ödeme FAILED) | `tickets.service.ts` `cancelPayment` |
| `GET /pos/payments/pending` | Şubenin bekleyen ödemeleri (`canCheck`, `canClose`, QR'da `expiresAt`) | `tickets.service.ts` `pendingPayments` |
| `GET /pos/accounts/pick?q=` | Ödeme ekranında cari seçimi (`POS_TAKE_PAYMENT`) | `staff-points.controller.ts`, `accounts.service.ts` `pick` |
| `GET /pos/accounts`, `GET /pos/accounts/:id` | Cari ekranı: liste, detay (`POS_ACCOUNT_MANAGE`) | `accounts.service.ts` `list`, `detail` |
| `POST /pos/accounts` | Satış ekranından cari aç | `accounts.service.ts` `create` |
| `POST /pos/accounts/:id/collect` | Cari tahsilat (nakit, kart, EFT, hesaba ödendi, diğer); `clientRequestId` ve `sessionId` için `pos-8.md` "Cari tahsilatın tekrarı" | `accounts.service.ts` `collect` |
| `GET /pos/accounts/:id/open-tickets`, `POST .../match`, `POST .../collections/:entryId/reverse` | Açık adisyonlar ve vade dağılımı, eşleşmemiş parayı bağlama, tahsilatı geri alma | `accounts.service.ts` |
| `GET /finance/parties/:id/pos-products`, `.../export` | Carinin aldığı ürünler, CSV ve Excel | `parties.service.ts`, `account-products.ts` |
| `GET /pos/accounts/requests/:clientRequestId` | Yanıtı kaybolan tahsilatın sonucu; yalnız okur | `accounts.service.ts` `collectResult` |
| `GET /pos/tickets/:id/loyalty` | Sadakatle ödeme önizlemesi (program, kullanılabilir, doğrulama türü) | `loyalty-pay.ts` `loyaltyQuote` |
| `GET /pos/staff-points/eligible?ticketId=` | Puanla alınabilir kalemler | `staff-points.service.ts` `eligible` |
| `POST /pos/tickets/:id/staff-purchase` | QR'la personel alımı isteği | `staff-points.service.ts` `createPurchase` |
| `GET /pos/staff-purchases/:id`, `DELETE …/:id`, `POST …/:id/complete` | İsteğin durumu, iptali, onaylanınca kasada tamamlanması | `staff-points.service.ts` `purchase`, `cancel`, `complete` |

**Personel telefonu** (oturum):

| Uç | İş |
| --- | --- |
| `GET /me/staff-points` | Kalan ve günlük puan, puanla alınabilir ürünler ("kaç puan eksik"), son hareketler |
| `GET /me/staff-points/purchases/:token`, `POST …/:token/confirm` | QR'daki alımı görme ve onaylama |

**Panel:**

| Uç | Yetki | İş |
| --- | --- | --- |
| `PUT /pos/payment-methods/order` | `POS_MANAGE` | Ödeme yöntemi sırası (sürükle-bırak) |
| `PUT /pos/ops/policy` | `POS_MANAGE` | Cari açık, bahşiş dağıtımı, şube personel puanı, `staffNoFreeExtras`, ortalama ayarları |
| `GET /pos-admin/tickets/by-sale/:saleId`, `GET /pos-admin/tickets/:id` | `SALES_VIEW` | Fişten POS adisyonu, olay günlüğü, panel bilgisi |
| `POST /pos-admin/tickets/:id/payments` | `POS_TAKE_PAYMENT` | Ödeme ekle (yöntem, tutar ≤ kalan, not, isteğe bağlı `clientRequestId`; kaynak PANEL) |
| `POST /pos-admin/tickets/:id/payments/:paymentId/return` | `POS_REFUND` | Kasası sayılmış ödemeyi açık adisyonda iade et |
| `POST /pos-admin/tickets/:id/payments/:paymentId/void` | `POS_PAYMENT_VOID` | Ödeme sil |
| `POST /pos-admin/tickets/:id/lines/:lineId/remove`, `…/restore` | `POS_VOID` | Kalem kaldır / 14 gün içinde geri al |
| `POST /pos-admin/tickets/:id/close` | `POS_TAKE_PAYMENT` | Adisyonu kapat (tutar eşitliği) |
| `POST /pos-admin/tickets/:id/reopen` | `POS_REOPEN` | Yeniden aç |
| `GET /pos-admin/reports/:report` (`payments`, `tips`, `refunds`, `unpaid`, `pending`, `mismatch-count`; `format=csv`) | `SALES_VIEW` | Ödeme raporları (`payment-reports.service.ts`) |
| `GET /pos-admin/reports/point-sales`, `staff-consumption`, `loyalty-products`, `accounts` | `SALES_VIEW` | Puan ile satışlar, personel tüketimi, Loyalty ürünleri, cari bakiyeleri (`pos5-reports.service.ts`) |
| `GET/PUT /pos-admin/staff-points/items[/:id]`, `POST …/apply-category`, `GET …/logs` | `POS_MANAGE` | Ürün puanları, kategoriye uygula (önizlemeli), değişiklik geçmişi |
| `GET /pos-admin/staff-points/wallets`, `PUT …/wallets/:membershipId`, `POST …/:membershipId/grant` | `POS_MANAGE` | Personel cüzdanları: günlük puan, puan yükleme (açıklamalı) |

Panel işlemleri satış ekranı motorundan geçer (`panel-tickets.service.ts`): yetki, onay kuralı ve tutar eşitliği aynıdır. Panelden alınan ödeme terminale gitmez.

### İş kuralları

**Tutarlar** (`payments.ts` `priceOf`, `paymentSums`):
- Ödenecek = `pricingOf(t).total` (indirim, ikram, promosyon, servis ücreti sonrası).
- Ödenen = SUCCESS (ve cihazda iptali bekleyen) ödemelerin `amount` toplamı; bahşiş hariç.
- Bekleyen = PENDING ödemeler. **Kalan = toplam − ödenen − bekleyen.**
- Tamamı ikram ya da %100 indirimli adisyon 0 ₺ ile kapanır.

**Kuruş paylaştırma** (`split.ts`; bütün tutarlar kuruş, tam sayı):
- **1/n pay:** kalan ÷ kalan kişi, **aşağı yuvarlanır**; son kişi kalanın **tamamını** öder (`equalShare`). Her ödemeden sonra kalan, kalan kişiye yeniden bölünür. 1000,00 ₺ / 3 → 333,33 + 333,33 + 333,34. Kişi sayısı 2–999.
- **Kalem payı:** ödenmemiş net × adet ÷ ödenmemiş adet; kalan adetlerin tamamı istenirse kalan net (son adet kalan kuruşu alır; `lineShare`). Net, `pricing.ts` satır netidir (indirim, promosyon, adisyon indirimi dahil).
- **Ödenmez, sadakat ve personel ödemesinin kalemlere payı:** tutar kalemlerin ödenmemiş net paylarına oranla `allocate` ile bölünür; servis ücreti ayrı pay (`SERVICE`) olarak katılır. Toplam her zaman tutara eşittir (`allocateOpen`). Kalan, önceki ödemelerin aynı kaleme yazılmış payları düşülerek bulunur (`mirror.openShares`); iki ödeme arasına ürün eklenince sonraki pay yalnız kalana dağılır. Satış kaydında hiçbir satır netinden fazlasını almaz: kalemine sığmayan pay öbür satırların kalanından düşer, satış toplamı her zaman adisyon toplamı eksi bu ödemelerdir. Eski sürümde yanlış yazılmış satışlar topluca düzeltilmez; adisyon yeniden işlenirse (iade, ödeme silme ya da düzeltme, yeniden açma) doğru tutarla yazılır.
- **İade:** kalemin para olarak dönen kısmı satışta kalan tutarıdır; Ödenmez ve personel puanı payı dönmez, sadakat payı puan olarak döner (`refund-quote.ts`, paylar `mirror.uncollectedShares`). Para, puan dışındaki ödemelere sondan başa, her ödemenin iade edilebilir kalanı kadar dağıtılır (`distributeRefund`).

**Ödeme biçimleri** (Kardo `kod/B-odeme.md` §1.4):
- FULL: kalanın tamamı; kalem kimliği gönderilmez, indirimli/servisli adisyon kısmi sayılmaz.
- AMOUNT: serbest tutar. Biçim verilmeden gelen tutar kalana eşit olmalı (POS-1 uyumu).
- ITEMS: tutar sunucuda kalem payından hesaplanır; `paidQuantity`/`paidAmount` artar.
- SPLIT: süren bölmenin sıradaki payı ya da parçası.
- Kısmilik sunucuda `paid ≥ total` ile belirlenir.
- Kasiyer 1/n bölmede başka biçimde öderse bölme biter; ekranda "Bölme bitti" yazar.

**Fazla ve eksik:**
- Tutar > kalan → 422 `PAYMENT_EXCEEDS_REMAINING` (istemci de engeller).
- Nakitte alınan ≥ tutar + bahşiş; para üstü kaydedilir. Biçim verilmişse alınan kalandan azsa kısmi ödemedir (tutar = alınan); ekran "kalan X kalacak" der. Biçimsiz eksik nakit 400 `POS_TENDERED_SHORT`.

**Kapanış** (`finishTotals`, `closeCommand`):
- `autoCloseOnPaid` açıksa kalan 0 ve bekleyen yokken adisyon PAID olur; masa kuralı (`closeTableOnPay`) eskisi gibi.
- Kapalıysa adisyon açık kalır, `CLOSE` kapatır.
- **Tutar eşitliği zorunlu:** başarılı toplam ≠ toplam → 409 `TICKET_UNBALANCED`; bekleyen varsa 409 `PAYMENT_PENDING`. "Ödeme doğrulamasını kapat" diye bir ayar yoktur.
- Ödemeli adisyonda toplam ödenenin altına düşerse (indirim, iptal, taşıma) 409 `TICKET_OVERPAID`.

**Ödenmiş kalem koruması:** `paidQuantity > 0` kalemde ödenmemiş adedi aşan iptal, zayi, taşıma, ikram, kalem indirimi, fiyat, adet düşürme ve çıkarma 409 `LINE_PAID` (`ticket-ops.ts` `paidGuard`). Ödemeli adisyonda `CANCEL_TICKET` ve `MERGE` 409 `POS_TICKET_PAID`.

**Ödemeye geçiş:** `payRequiresSaved` açıkken taslak kalem varsa 409 `POS_DRAFT_LINES` (kalem adlarıyla). Kapalıyken kişinin taslakları ödemede kayda geçer (`sentAt`).

**Ödeme silme:**
- Yalnız açık adisyonda; sebep zorunlu (`PAYMENT_VOID` sebep listesi).
- Kart/QR ödemesinde sürücü varsa önce `PENDING_DEVICE_VOID`; cihaz onaylarsa `VOIDED`, reddederse ödeme SUCCESS'e döner ve 409 `PAYMENT_VOID_FAILED`.
- Silinen ödeme satış kaydında `removed: true` ve silen adıyla durur, toplamlara girmez. Kalem payları ve cari/sadakat/personel hareketi geri alınır (`voidPaymentRow`).
- Ödenmiş adisyonda ödeme silinmez: önce `REOPEN` ya da `REFUND`.

**Ödeme düzeltme:** yalnız SUCCESS ödemede yöntem değişir (aynı tutar), iz `edits`'e yazılır. Cihazdan geçen (ya da geçecek) ödeme 409 `PAYMENT_EDIT_TERMINAL`; cari, sadakat, personel puanı ve ödenmez 409 `PAYMENT_EDIT_KIND` (silinip yeniden alınır).

**Yeniden açma:** PAID → OPEN, sebep zorunlu, `reopenCount` artar, satış kaydı açığa döner, ödemeler kalır. Masada başka açık adisyon varsa (çoklu adisyon kapalıyken) 409 `TABLE_OCCUPIED`. İade yapılmış adisyon açılmaz (409 `POS_REOPEN_REFUNDED`).

**İade:**
- Yalnız PAID adisyonda; açık adisyonda ödeme silinir ya da kasası sayıldıysa `PAYMENT_RETURN` ile iade edilir (400 `POS_REFUND_INVALID`).
- Onay: iade kuralı onay yetkisi olan kişiye de uygulanır ve eşik aynı satışın bugünkü iadeleriyle toplanarak tartılır; hesap sahibi beklemez. Alınmış ödemeyi silmek de aynı sınıra uyar. Ayrıntı: `docs/pos-4.md`, "Büyük iadede ikinci onay" ve "Alınmış ödemeyi silmede ikinci onay".
- Kısmi iadede servis ücreti dönmüyorsa iade penceresi bunu yazar.
- Tutar (`refund-quote.ts`): kısmide kalemlerin net payı ve servis ücretinden payı, tam iadede kalan tahsilatın tamamı. Servis kalemlere net tutarlarıyla bir kez paylaştırılır ve birikimli adetle iade edilir; parçaların toplamı sıradan bağımsız olarak ödenene eşittir. Tutarı olan bütün kalemleri kapatan kısmi iade kalanın tamamını verir. İade yalnız tahsil edilenden: Ödenmez ve personel puanı yazılan pay ile bahşiş geri verilmez.
- Puanla ödenen pay: kalemin tutarı satışta kalan parası ve puan payı olarak ikiye ayrılır; para yönteminden, puan üyeye döner. Ödül ürününde aynı kalemin önce ödül adedi puanıyla döner. Örnek: 300 + 100 liralık adisyonda 120 puan ve 280 nakit varsa 100 liralık kalemin iadesi 70 nakit ve 30 puandır.
- Hiç para alınmamış kalem (Ödenmez, personel puanı, ikram) tek başına iade edilmez: `POS_REFUND_INVALID`, "İade tutarı sıfır." Tam iadede ya da parası alınan bir kalemle birlikte seçilince 0 tutarla döner; adedi iade edilmiş sayılır, `restock` açıksa stoğa girer. Adisyonda iade edilecek tahsilat kalmadıysa stok panelden düzeltilir.
- Eski kuralla fazla ya da yanlış kaleme yapılmış iadeler değiştirilmez. Sonraki iade kalan tahsilatı aşmaz; kalan para öbür kalemlerden düşer.
- Onaydan önce gösterilecek tutar, servis ve ödeme dağılımı: `POST /pos/tickets/:id/refund-preview`.
- Dağıtım (puan dışında) sondan başa. Kart/QR → terminal `refund`; cihaz reddederse belge durur, ekranda "elle iade edin" uyarısı (`refundIssues`). Nakit → kasadan. Cari → alacak. Sadakat → puan geri.
- Satış kaydı: ayrı fiş, `type: RETURN`, `externalId: <ticketId>:refund:<seq>`, fiş no `<no>-İ<seq>`. `restock` kapalıysa satırda adet 0 yazılır (stok dönmez, para iadesi raporda kalır). Satırlar satıştakiyle aynıdır: set menü bileşenlerine, ücretli seçenek kendi satırına ayrılır, tutar satıştaki paylarıyla bölünür. Böylece stok, maliyet ve ürün adedi satışta yazılanı geri alır. Bu düzenden önce yazılan menü iadeleri tek satır kalır. Servis ücreti `serviceCharge` alanındadır, ürünlere binmez. Puan olarak dönen pay satıştaki gibi fişin toplamına, satırlarına ve ödemelerine girmez: tam iadeden sonra satış eksi iadeler toplamda, üründe, KDV oranında ve ödeme yönteminde sıfırdır.
- Stok: kasadaki seçim geçerlidir; `restockReturns` ayarı yalnız dışarıdan gelen satışların iadesinedir. İade raporundaki "Stoğa döndü" yazılmış stok hareketinden okunur.
- Sadakat kazanımı iade oranında `ADJUST` hareketiyle düşülür (`reverseLoyaltyEarn`).
- Ödenmiş adisyon silinemez ve iptal edilemez; yalnız iade.

**Bahşiş:** yalnız yöntem `allowTip` ve ayar `tipsEnabled` iken (`POS_TIP_NOT_ALLOWED`, `POS_TIP_DISABLED`). Adisyon toplamına sayılmaz; `PosTicket.tipTotal` ve satış kaydında `tipTotal`. Kartta terminale tutar + bahşiş gider. Dağıtım kuralı (`tipDistribution`) raporda: ödemeyi alan, masanın garsonu ya da havuz.

**Kart terminali** (`card-terminal.ts`, `tickets.service.ts` `afterCommand`, `settle`):
- Yöntemin `terminalType`'ı CARD, MEAL_CARD_APP, MOBILE ya da BANK_QR ise ve sürücü varsa ödeme PENDING yazılır, işlem kaydedilir; terminal **işlem dışında** çağrılır, sonuç ikinci işlemde uygulanır.
- APPROVED → SUCCESS + banka, onay kodu, referans, son 4 hane. DECLINED/CANCELLED → FAILED + `failureCode`, kalem payları geri. TIMEOUT/PENDING → bekler.
- Bağlı cihaz yoksa kart, yemek kartı ve mobil ödeme için `allowCloseWithoutIntegration` kapalıyken sunucu 409 `TERMINAL_UNAVAILABLE` döndürür. `NONE` ve `CASH` kanalı da bu kontrolü atlayamaz.
- Elle tahsilat açıksa kasiyer ayrı cihazdaki onayı kontrol eder. Kasadan gönderilen `PAY` komutu `externalCardConfirmed: true` ve bahşiş hariç `amount` içerir. Bu işlem `MANUAL` kaydı oluşturur. Kasa karttan para çekmez. Cihaz sonradan bağlandıysa veya tutar değiştiyse kayıt engellenir. Yeniden tahsilat öncesi cihaz kaydını doğrulayın.
- Banka QR: terminal QR içeriğini verir (`qrPayload`, ekranda `qrSvg`); 60 sn içinde sonuç gelmezse yoklamada FAILED (`QR_TIMEOUT`).
- Terminal çağrısı ödeme kimliğiyle tekildir.

**Cari (ACCOUNT)** (`accounts.ts`):
- İşletmede `accountsEnabled` kapalıysa 409 `ACCOUNTS_DISABLED`; parti `posAccount` olmalı; müşteri seçilmeden 400 `ACCOUNT_REQUIRED`.
- Bakiye = Σ hareket (geri alınmamış). Eksi bakiye kapalıyken ya da `creditLimit` aşılınca 422 `ACCOUNT_LIMIT` (mesajda kalan limit). `POS_ACCOUNT_MANAGE` sahibinin PIN'iyle aşılır; onay kaydı `ACCOUNT_LIMIT` işlemiyle yazılır.
- Tahsilat yöntemleri: nakit, kart, EFT, hesaba ödendi, diğer (`COLLECT_METHODS`). Vadesi geçmiş borç: tahsilat en eski harcamadan düşer (`overdueOf`).

**Cari tahsilatın adisyonlarla eşleşmesi** (`account-matching.ts`; ekran için `sozlesme/cari-adisyon-secimi.md`):

- Bakiye yalnız cari hareketlerinin toplamıdır. Eşleşme (`pos_account_allocations`) hangi paranın hangi adisyonu kapattığını yazar, hiçbir tutarı değiştirmez. Her an `bakiye = eşleşmemiş + avans - kalan borç`.
- Tahsilatta adisyon seçilirse para seçim sırasıyla onlara gider, fazlası avans kalır. Seçim yoksa en eski borçtan başlanır; avans sonraki cari satışı kendiliğinden kapatır.
- Seçilen adisyonun borcu bu arada kapandı ya da değiştiyse tahsilat hiç yazılmaz. Bütün işlemler önce cari satırını, sonra kasa kilidini alır.
- Bu özellikten önceki tahsilat (`matching` boş) eşleşmemiştir; hangi adisyonu kapattığı uydurulmaz. Yalnız sıralamada en eski borçları karşıladığı varsayılır, aynı borç ikinci kez istenmez. Kişi isterse `match` ile bağlar.
- Adisyon iade edilir ya da ödemesi silinirse fazla eşleşme sondan çözülür, para avans olur. Çözülen satır silinmez (`released_at`).
- Tahsilat geri alınırsa kapattığı adisyonlar yeniden açılır. Kasası sayılmamışsa kayıt geri alınır; sayılmışsa o sayım değişmez, para bugünkü açık kasadan eksi bir tahsilat satırıyla çıkar (`reverses_id`).
- Vadesi geçmiş borç gerçek eşleşmeden sonra kalan tutardır.

**Carinin aldığı ürünler** (`account-products.ts`): cariye yazılan ödemelerin kalem payları, iadeleri düşülmüş, iş gününe göre. Toplam, aynı dönemin cari hareketlerindeki satışa eşittir. Ürün payı kayıtlı olmayan eski harcama ayrı satırdadır. Kalem iadesi o kalemin para olarak dönen payından ve servis payından düşer; öteki ürünler değişmez.

**Sadakat (LOYALTY)** (`loyalty-pay.ts`):
- Adisyonda üye ve etkin program gerekir (400 `LOYALTY_NO_MEMBER`).
- Programa göre: para puan (tutar ≤ kullanılabilir puan), damga (ödül tek ürün adedi), yüzde indirim (oran × kalan, sıklık sınırı). Yetmezse 422 `LOYALTY_NOT_ENOUGH`.
- Doğrulama: kart koduyla tanınan üye kart okutulmuş sayılır; telefonla tanınan üye SMS kodu (`loyaltyCode`) ya da `POS_LOYALTY` yetkili personelle.
- Kullanım hareketi ödemeyle aynı işlemde yazılır (bakiye hemen düşer); silmede ve iadede geri gelir.
- Elle indirimli adisyonda sadakat ve sadakatli adisyonda elle indirim 422 `LOYALTY_WITH_DISCOUNT`. Sadakatli adisyonda `loyaltyAllowed=false` yöntem 422 `METHOD_NOT_LOYALTY`.
- Satış kaydında kalemlere "Sadakat" indirimi olarak yansır; kazanım indirim sonrası tutardan.

**Personel puanı (STAFF_POINTS)** (`staff-points.ts`, `staff-points.service.ts`):
- Ürün `staffAllowed` + `staffPoints`; `branchStaffPoints` açıkken şube puanı (`PosMenuItemPrice.staffPoints`) geçer.
- Ödeme yalnız kalemle (ITEMS; değilse 400 `POS_STAFF_ITEMS`). Gereken = Σ adet × puan; önce günlük puan (gün şubenin saat diliminde), sonra biriken. Yetmezse 422 `STAFF_POINTS_SHORT`; alınamayan ürün 422 `STAFF_NOT_ALLOWED`.
- `staffNoFreeExtras` açıkken ek ücretli seçenekli kalem puanla alınmaz (422 `STAFF_NOT_ALLOWED`).
- İki yol: personel PIN'i (`staffMembershipId` + `staffPin`) ya da QR (`/m/puanim/onay/:token`; 5 dk; kasa ekranı 2 sn'de bir yoklar, onaylanınca tamamlar).
- Ciroya girmez; satış kaydında "Personel tüketimi" olarak ikram gibi yansır.

**Ödenmez (UNPAID):** `POS_UNPAID` yetkisi (yoksa yöntem ekranda görünmez; sunucu 403 `POS_UNPAID_NOT_ALLOWED`, yerinde onay yok); sebep listeden zorunlu; tutar ≤ kalan; kalemlere oranla paylaştırılır. Ciroya girmez, ikram raporunda liste değeriyle görünür; ödeme satırı satış kaydına yazılmaz.

**Olay günlüğü:** her POS-5 komutu `PosTicketEvent` yazar (tutar, yöntem, biçim, bölme, bahşiş, para üstü, sebep). Terminal sonuçları `PAYMENT_RESULT` ve `PAYMENT_VOID_RESULT` olaylarıdır. Parasal etki `amount` alanında (silme, iade, ödenmez).

**Eşzamanlılık:** komutlar `clientOpId` ile tekil; aynı adisyona eşzamanlı iki ödemede satır kilidi ve sürüm (biri 409 `TICKET_VERSION`); toplam aşılmaz.

### Yetkiler (`access/permissions.ts`)

| Yetki | Kapsam |
| --- | --- |
| `POS_TAKE_PAYMENT` | Ödeme al, bölme, kapatma, bekleyeni iptal |
| `POS_PAYMENT_VOID` | Ödeme silme (kartlıda cihazda iptal) |
| `POS_PAYMENT_EDIT` | Ödemenin yöntemini düzeltme |
| `POS_REFUND` | İade |
| `POS_UNPAID` | Ödenmez ile kapatma |
| `POS_LOYALTY` | Sadakatle ödeme, telefonla tanınan üyeyi doğrulama |
| `POS_ACCOUNT_MANAGE` | Cari ekranı, tahsilat, cari limitini onaylama |
| `POS_REOPEN` | Kapanmış adisyonu yeniden açma |

Hazır roller (`role-templates.ts` ve göç):
- Hesap sahibi, işletme yöneticisi ve şube müdürü: hepsi.
- Vardiya sorumlusu: `POS_TAKE_PAYMENT`, `POS_LOYALTY`. Silme, iade, ödenmez ve cari yöneticinin onayıyla.
- `POS_SELL` olan her rol (ör. kasiyer): `POS_TAKE_PAYMENT`.

Onay kuralları (`ops-policy.ts` `APPROVAL_ACTIONS`): `PAYMENT_DELETE` → `POS_PAYMENT_VOID`, `REFUND` → `POS_REFUND`; yeni `PAYMENT_EDIT` → `POS_PAYMENT_EDIT`, `REOPEN` → `POS_REOPEN`. Sebep türleri: `UNPAID`, `REFUND`, `PAYMENT_VOID`, `REOPEN` (hazır listeleriyle).

Sipariş terminali ödeme alamaz (403 `TERMINAL_ROLE`); yetkisiz kişi 403 `POS_PAYMENT_NOT_ALLOWED`.

### Ayarlar (`pos/settings.ts`, "Ödeme" grubu; işletme → profil → terminal)

| Ayar | Varsayılan | Anlamı |
| --- | --- | --- |
| `autoCloseOnPaid` | açık | Kalan 0 olunca adisyon kapanır; kapalıysa "Adisyonu kapat" |
| `confirmPayment` | kapalı | Hızlı ödemede "Emin misiniz?" (Kardo `disable_payment_confirmation`'ın tersi) |
| `fastPayment` | açık | Adisyonda hızlı ödeme düğmeleri |
| `defaultPaymentAmount` | `REMAINING` | Ödeme ekranında tutar alanı: kalan ya da boş (Kardo `default_payment_amount`) |
| `tipsEnabled`, `tipPresets` | açık, [5, 10, 15] | Bahşiş ve hızlı yüzdeler (en çok 5, 1–100) |
| `payRequiresSaved` | kapalı | Taslak kalem varken ödeme yok |
| `singleFiscalReceipt` | açık | Kısmi ödemede tek mali fiş; **yalnız saklanır**, POS-9'da uygulanır |

İşletme ödeme ayarları (`PosOpsPolicy`, panelde "İşlem kuralları › Ödeme" sekmesi): cari hesap açık, bahşiş dağıtımı, şube personel puanı, personelin ek ücretli seçeneği puanla alamaması, ortalamadan cari/ikram hariç tutma (raporu POS-8).

### Hata kodları

| Kod | Durum | Ne zaman |
| --- | --- | --- |
| `PAYMENT_EXCEEDS_REMAINING` | 422 | Tutar kalandan fazla |
| `TICKET_UNBALANCED` | 409 | Kapanışta ödemeler toplamı tutmuyor |
| `PAYMENT_PENDING` | 409 | Bekleyen kart ödemesi varken kapanış ya da fazla ödeme |
| `TICKET_OVERPAID` | 409 | Toplam ödenenin altına düşüyor |
| `LINE_PAID` | 409 | Ödenmiş adet değiştirilmek isteniyor |
| `POS_TICKET_PAID` | 409 | Ödemeli adisyonda iptal ya da birleştirme |
| `POS_DRAFT_LINES` | 409 | `payRequiresSaved` açıkken taslak kalem |
| `POS_PAYMENT_NOT_ALLOWED`, `TERMINAL_ROLE` | 403 | Ödeme yetkisi yok / sipariş terminali |
| `POS_UNPAID_NOT_ALLOWED` | 403 | Ödenmez yetkisi yok |
| `POS_SPLIT_INVALID`, `POS_SPLIT_NONE`, `POS_SPLIT_DONE` | 400 | Kişi sayısı 2–999 dışı, geçersiz parça; bölme yok; paylar bitti |
| `POS_TENDERED_SHORT` | 400 | Biçimsiz ödemede eksik nakit |
| `POS_TIP_DISABLED`, `POS_TIP_NOT_ALLOWED` | 400 | Bahşiş kapalı / yöntem bahşiş almaz |
| `POS_TIP_LIMIT` | 400 | Bahşiş yöntemin yüzde tavanını aşıyor |
| `POS_METHOD_ROLE` | 403 | Yöntem kişinin rolüne kapalı (`docs/sozlesme/odeme-yontemi-kurallari.md`) |
| `POS_SKIP_VALIDATION_REJECTED` | 400 | İstemci cihaz doğrulamasını atlamak istedi |
| `TERMINAL_UNAVAILABLE` | 409 | Sürücü yok ve yöntem entegrasyonsuz kapatılamaz |
| `PAYMENT_VOID_FAILED` | 409 | Cihaz iptali reddetti; ödeme geçerli kaldı |
| `PAYMENT_EDIT_TERMINAL`, `PAYMENT_EDIT_KIND` | 409 | Cihazdan geçen / tür kurallı ödeme düzeltilmez |
| `POS_PAYMENT_STATE`, `POS_PAYMENT_SAME` | 400 | Ödeme bu işlem için uygun değil / aynı yöntem |
| `POS_REOPEN_REFUNDED` | 409 | İadeli adisyon yeniden açılmaz |
| `POS_REFUND_INVALID` | 400 | Açık adisyonda iade, adet aşımı, iade edilecek tahsilat yok |
| `ACCOUNTS_DISABLED` | 409 | Cari kapalı |
| `ACCOUNT_REQUIRED` | 400 | Müşteri seçilmedi |
| `ACCOUNT_LIMIT` | 422 | Eksi bakiye ya da borç limiti aşımı |
| `LOYALTY_NO_MEMBER` | 400 | Adisyonda üye yok |
| `LOYALTY_NOT_ENOUGH` | 422 | Puan ya da damga yetmiyor |
| `LOYALTY_WITH_DISCOUNT` | 422 | Elle indirim ile sadakat birlikte |
| `METHOD_NOT_LOYALTY` | 422 | Sadakatli adisyonda izinsiz yöntem |
| `STAFF_POINTS_SHORT`, `STAFF_NOT_ALLOWED` | 422 | Puan yetmiyor / ürün puanla alınamaz |
| `STAFF_PIN_INVALID` | 403 | Personel PIN'i hatalı (kalan deneme ile) |
| `STAFF_POINTS_METHOD_MISSING` | 409 | İşletmede "Personel puanı" yöntemi yok |
| `STAFF_PURCHASE_*` (`EXPIRED`, `DONE`, `MISMATCH`, `NOT_CONFIRMED`, …) | 4xx | QR alımı süresi doldu, kullanıldı, adisyon değişti, onaylanmadı |
| `CLOSING_LOCKED` | 409 | Panelden düzeltmede o günün kasa kapanışı onaylı |
| `POS_EDIT_WINDOW` | 409 | Kapanıştan 14 gün sonra panelden düzeltme |
| `POS_SHORTCUT_TAKEN` | 400 | F-kısayolu başka yöntemde |
| `QR_TIMEOUT` (`failureCode`) | — | Banka QR 60 sn'de onaylanmadı |

### Sahte kart terminali (`card-terminal-drivers.ts`)

Arayüz `card-terminal.ts` `CardTerminal`: `charge`, `status`, `cancel`, `void`, `refund`; Nest belirteci `CARD_TERMINAL`.

`CARD_TERMINAL_DRIVER`:
- `fake`: geliştirme ve testlerde varsayılan. Üretimde reddedilir (kart çekilmeden ödeme alınmış sayılırdı).
- `none`: üretimde varsayılan. `available=false`; motor terminali çağırmaz, `allowCloseWithoutIntegration` kuralı geçer.

`FakeCardTerminal` kuyruk senaryoları:
- `queue('DECLINED', 'TIMEOUT', …)` ile sonuçlar **tek kuyruktan sırayla** tüketilir (çekim, durum, iptal, cihaz iptali, iade).
- Kuyruk boşsa olağan sonuç: çekim, durum, cihaz iptali ve iade APPROVED; bekleyeni iptal CANCELLED; banka QR çekimi PENDING ve `FAKEQR:<paymentId>:<tutar>` içeriği.
- APPROVED sonucunda sahte banka, onay kodu, referans ve son 4 hane `4242`.
- Aynı ödeme kimliğiyle ikinci çekim ilk sonucu döner (tekil istek). `calls` günlüğü testler içindir.

### Ekranlar

**Satış ekranı** (`apps/web/src/pages/pos/`):
- Adisyon panelinde ödenen ve kalan, hızlı ödeme düğmeleri (`fastPayment` işaretli yöntemler), F1–F12 kısayolları (yöntemin tuşu; yoksa F8 nakit, F9 kart; F2/F4/F6/F7 ayrılmış), F7 ödeme ekranı, kalan 0 ve otomatik kapanış kapalıyken "Adisyonu kapat".
- `payment/PaymentScreen.tsx` (tam ekran): solda kalemler (kalem bazlı seçim; ödenen kalem soluk, üstü çizili, "Ödendi", seçilemez) ve ödeme geçmişi; sağda Seçilen / Ödenen / Kalan / Toplam, tutar, tuş takımı, bahşiş, yöntemler (≤ 4 doğrudan, fazlası "Diğer ödemeler"), "Toplamı değiştirenler" satırı.
- `payment/Keypad.tsx`: 0–9, 00, virgül, sil, temizle, 1/2, 1/3, 1/4, 1/n (≥ 56 px).
- `payment/SplitPanel.tsx`: kişiye göre bölme; kalemler kişilere **dokunarak** atanır (kısmi adet), parçalar ayrı ödenir.
- `payment/PaymentHistory.tsx`: yöntem, tutar, bahşiş, alınan/para üstü, durum, silme ve düzeltme.
- `PaymentDialog.tsx`: nakit adımı (alınan, para üstü, hızlı tutarlar, "kalan X kalacak"), kart onayı, ödeme sonrası `PaidScreen` (ödemeler, İade, Yeniden aç).
- `payment/TerminalWait.tsx`: 10. sn "Kontrol et", 90. sn "Kapat (ödeme beklemede kalır)" ve "İptal et"; ret metni, "Yeniden dene", "Başka yöntem"; banka QR'da QR görseli.
- `payment/PendingPayments.tsx`: ⋮ menüsünden bekleyen ödemeler; yokla, iptal et, adisyonu aç.
- `payment/AccountPicker.tsx` (cariye yaz: arama, limit rozeti, "Yetkili onayıyla yaz") ve `payment/AccountsScreen.tsx` (⋮ › Cari hesaplar: liste, detay, tahsilat).
- `payment/LoyaltyPay.tsx`, `payment/StaffPurchase.tsx` (PIN ya da QR), `payment/UnpaidDialog.tsx`, `payment/RefundDialog.tsx` (kalem ve adet, stoğa al), `payment/ReasonPrompt.tsx` (sebep + yerinde onay), `payment/useApproval.tsx`.
- `TicketsDrawer.tsx`: kapanmış adisyonda İade ve Yeniden aç.
- Durum ve mantık: `payment/usePayments.tsx` (akışlar), `payment/paymentModel.ts` (saf hesap: kalan, 1/n payı, kalem seçimi, tuş takımı, bahşiş, F-tuşları), `payment/directCommand.ts`.

**Panel:**
- Ödeme yöntemleri (`PosPaymentMethodsPage.tsx`): sürükle-bırak sıra, sağlayıcı (Multinet, Pluxee/Sodexo, Edenred, Setcard, Metropol, Tokenflex ya da serbest), hızlı ödeme, kısayol (tekil, uyarılı), "sadakatle kullanılabilir", bahşiş, banka QR türü.
- İşlem kuralları › Ödeme sekmesi (`PosOpsRulesPage.tsx`): cari, bahşiş dağıtımı, personel puanı ayarları, ortalama ayarları; onay kurallarında ödeme düzeltme ve yeniden açma.
- Ayarlar ve profiller: "Ödeme" grubu (`SettingsEditor.tsx`, `settingsLayers.ts`).
- Fiş ayrıntısında POS bölümü (`PosReceiptActions.tsx`): ödeme ekle, adisyonu kapat (kalan varken pasif ve nedeni), kalem kaldır / geri al, ödeme sil, yeniden aç, iadeler, olay günlüğü zaman çizelgesi; "Tekrar yazdır" yer tutucusu pasif.
- Ödeme raporları `/panel/satis-ekrani/odeme-raporlari` (`PosPaymentReportsPage.tsx`): Ödemeler, Bahşiş, İadeler, Ödenmez, Bekleyen, Puan ile satışlar, Personel tüketimi, Loyalty ürünleri, Cari bakiyeleri; süzgeçler adreste, CSV.
- Personel ürün puanları `/panel/satis-ekrani/personel-puanlari` (`PosStaffPointsPage.tsx`): satır içi puan ve izin, kategori süzgeci, "Kategoriye uygula" (önce kaç ürünün değişeceği), değişiklik geçmişi.
- Personel indirimleri `/panel/satis-ekrani/personel-indirimleri` (`PosStaffWalletsPage.tsx`): günlük puan, puan yükleme (açıklama zorunlu).
- Kasa merkezi (`PosHubPage.tsx`): "Tutarı hatalı fişler" kartında **"POS fişleri: 0 hatalı"** sayacı.
- Cari kartı (`PartiesPage.tsx`, `PartyDetailPage.tsx`): "POS cari hesabı", eksi bakiye, borç limiti; satış ekranı bakiyesi, vadesi geçmiş; ekstrede fişe bağlı satırlar.

**Personel telefonu:** `/m/puanim` (`MyStaffPointsPage.tsx`: kalan ve günlük puan, alınabilir ürünler, "kaç puan eksik", son hareketler) ve `/m/puanim/onay/:token` (`MyStaffPurchasePage.tsx`: QR'daki alımı onayla; puan yetmezse uyarı ve pasif düğme).

### Dokunuş sayıları

Bileşen testinde sayılır (`PaymentScreen.test.tsx`, `touches()`):

| Akış | Dokunuş | Yol |
| --- | --- | --- |
| Tam nakit | 2 | Nakit → Enter |
| Hızlı yöntem ya da F-tuşu | 1 | İşaretli yöntem düğmesi ya da kısayolu (`confirmPayment` kapalıyken) |
| 1/2 bölme | 4 | Ödeme ekranı → 1/2 → Nakit → Enter |
| Kalem bazlı | 3 | Ödeme ekranı → kalem → yöntem (nakitte ya da kart onayında + Enter) |

Kardo'da tam nakit 3–4 dokunuş (Ödeme Al → Nakit → hızlı tutar/Tamamla).

## Kardo'dan aynen alınan kurallar ve sabitler

| Kural / sabit | Kaynak | Bizde |
| --- | --- | --- |
| 1/n: pay = kalan ÷ kalan kişi, kuruş son kişide; her ödemeden sonra yeniden bölme | `kardo-canli-inceleme:docs/kardo-inceleme/kod/B-odeme.md` §1.3 (`helpers/splitPayment.js:21-45`) | `split.ts` `equalShare` |
| Kişi sayısı en çok 999 (`MAX_SPLIT_COUNT=999`), en az 2 | aynı §1.3 | `split.ts` `MIN_SPLIT_PARTS`, `MAX_SPLIT_PARTS`; web `paymentModel.ts` |
| Ödeme isteğinin üç biçimi (tam, kalem, serbest tutar) | `kod/B-odeme.md` §1.4 | `PAY_MODES` + SPLIT |
| Bekleyen kart ödemesi: 10. sn "Kontrol et", 90. sn "Kapat" (iptal etmez) | `kod/B-odeme.md` §1.9 | `card-terminal.ts` `PENDING_CHECK_AFTER_MS`, `PENDING_CLOSE_AFTER_MS`; `TerminalWait.tsx` |
| Banka QR 60 sn'de başarısız | `kod/B-odeme.md` §1.9 | `card-terminal.ts` `QR_TIMEOUT_MS` |
| Cari tahsilatın 5 yöntemi (nakit, kart, EFT, hesaba ödendi, diğer) | `kod/B-odeme.md` §7.1 (AddBalance) | `accounts.ts` `COLLECT_METHODS` |
| Sadakatle kullanılamayan yöntem (`loyalty_allowed`); elle indirimli adisyonda sadakat yok | `kod/B-odeme.md` §7.4 | `PosPaymentMethod.loyaltyAllowed`; `METHOD_NOT_LOYALTY`, `LOYALTY_WITH_DISCOUNT` |
| Personel alımı QR'la: POS QR gösterir, personel telefonundan onaylar; "gerekli / mevcut / yetersiz puan" | `K kod/F:89` | `PosStaffPurchase`, `StaffPurchase.tsx`, `/m/puanim/onay/:token` |
| Şubeler personel puanını belirleyebilir (`branches_can_set_staff_points`) | `K pos/16:67` | `PosOpsPolicy.branchStaffPoints`, `PosMenuItemPrice.staffPoints` (arayüzü yok, aşağıda) |
| Hızlı ödeme yöntemi bayrağı ve yöntem başına F1–F12 | `K kod/B:46-48` | `fastPayment`, `shortcutKey` |
| Ödeme penceresinin varsayılan tutarı | `K pos/16:64` | `defaultPaymentAmount` |

## Kardo'dan fazlamız

- **Para üstü kaydı:** alınan nakit ve para üstü ödeme satırına, toplam adisyona yazılır (Kardo'da yalnız ekranda).
- **Bahşiş:** satış ekranında bahşiş, yöntem başına izin, hızlı yüzdeler, dağıtım kuralı ve raporu (Kardo POS'unda yok; yalnız müşteri uygulamasında).
- **Tutar eşitliği zorunlu:** adisyon ödemeler toplamı kuruşu kuruşuna tutmadan kapanmaz (`TICKET_UNBALANCED`); Kardo 0,20 ₺ eşikle sonradan yakalar.
- **Ödenmiş adisyon silinmez, yalnız iade:** ayrı iade belgesi, RETURN satış kaydı, stok ve sadakat geri alınır.
- **Ödeme silme, iade ve yeniden açma onaylı:** üçü de yetki, sebep ve onay kuralına bağlı (Kardo'da yeniden açma kapısız).
- **Bekleyen ödemeler listesi ve gerçek iptal:** "Kapat" ile bırakılan ödeme asılı kalmaz; listeden yoklanır ya da cihazda iptal edilir.
- **Bölme bitti bildirimi:** kasiyer elle tutar yazınca ya da kalem seçince bölme biter ve ekranda söylenir (Kardo sessizce bitirir).
- **Cari ekranı yetkili:** `POS_ACCOUNT_MANAGE` (Kardo'da rota korumasız); limit rozeti, yetkili PIN'le aşma ve onay kaydı; vadesi geçmiş borç.
- **"POS fişleri: 0 hatalı" sayacı:** kasa merkezinde önlemenin kanıtı.
- **Panelden düzeltme 14 gün + geri al:** kalem kaldırma sebep, yetki ve kayıtla; kasa kapanışı onaylı günde parasal düzeltme yok (`CLOSING_LOCKED`).
- **Olay günlüğü:** her ödeme, silme, düzeltme, iade, yeniden açma ve terminal sonucu adisyonun zaman çizelgesinde.
- Kalem ve kişi bazlı bölmede kısmi adet; ödenmiş kalem koruması kişi/kalem bazında.
- Yemek kartı sağlayıcısı yapılandırmayla eklenir (Kardo'da sabit küme).
- İstemcinin cihaz doğrulamasını atlaması reddedilir (Kardo bayrağı istemciden gönderiyor, `K pos/16:25`).
- F-kısayolu sunucuda tekil (`POS_SHORTCUT_TAKEN`).

## Sahte sağlayıcıyla bırakılanlar ve gerçek entegrasyona kalanlar

| Konu | Bugün | Gerçek entegrasyon |
| --- | --- | --- |
| Banka POS'u ve ÖKC-POS (kart çekimi, cihazda iptal, iade) | `CardTerminal` arayüzü + `FakeCardTerminal`; üretimde `none` (entegrasyonsuz kapatma bayrağıyla elle onay) | POS-9 (ÖKC/TSM) ve kasa köprüsü (POS-6 cihaz köprüsü sözleşmesi) |
| Banka QR | Aynı arayüz, BANK_QR kanalı, 60 sn kuralı; sahte QR içeriği | Banka sağlayıcısı (sözleşme gerekir) |
| Yemek kartı (Multinet, Pluxee, Edenred, Setcard, Metropol, Tokenflex) | Sağlayıcı etiketi; çekim terminal kanalı `MEAL_CARD_APP` | Sağlayıcı API'leri |
| SMS ile sadakat doğrulama | Kod doğrulama var olan sadakat doğrulamasından; personel doğrulaması yedek | Gerçek SMS gönderimi |

## Varsayımlar

- **Bölme kaydı:** planda `PosTicketSplit` tablosu yazıyordu. Bölme süren tek bir duruma indiği için `PosTicket.split` JSON alanında tutuldu; ödenen paylar ödemelerden (`splitPart`, `splitOf`, `splitLabel`) okunur.
- **Cihazda iptali beklenen ödeme** (`PENDING_DEVICE_VOID`) sonuç gelene kadar ödenmiş sayılır.
- **Ödenmez ve personel puanı** ödeme satırı olarak satış kaydına yazılmaz; kalemlere ikram gibi yansır. Sadakat ödemesi indirim olarak yansır.
- **Tam iade** kalan tahsilatın tamamıdır (servis ücreti dahil); ödenmez ve personel puanıyla karşılanan kısım iade edilmez.
- **Panelden alınan ödeme** kaynak PANEL ile yazılır ve terminale gitmez.
- **Sadakat doğrulama:** kart koduyla tanınan müşteri (`c:` öneki) kart okutulmuş sayılır.

## Yapılmayanlar

D1 birleşiminde PostgreSQL ve port gerektiren uçtan uca testler çalıştırılmadı.
Hesap yalıtımı ve iki kısayol adının ortak davranışı `pos-d1a.e2e-spec.ts`
içinde sınanır. Yönetici `TEST_ADMIN_URL` tanımlayarak aşağıdaki komutu çalıştırabilir.
Gerçek cihaz, mali belge ve dış servis kullanılmadı. Diğer POS-5 açıkları tabloda.

```sh
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects db --testPathPattern='test/pos-.*[.]e2e-spec[.]ts$')
```

| Madde | Neden | Nerede kapanacak |
| --- | --- | --- |
| Cari tahsilatın kasa kapanışına "cari tahsilat" kalemi olarak düşmesi | Kasa oturumu ve kapanışın POS verisiyle dolması POS-8'in işi; tahsilat `PosAccountEntry`'de yöntemiyle hazır. | POS-8 |
| Kısmi ödemede tek mali fiş (`singleFiscalReceipt`) | Ayar yalnız saklanıyor; mali fiş yok. | POS-9 |
| Personel PIN'i ve sadakat SMS kodunda yanlış deneme sayacının kalıcı olması | Tür kuralı ödemeyle aynı işlemde çalışır; komut reddedilince sayaç da geri alınır. Onay PIN'indeki gibi ayrı işlemde sayılmalı. | POS-10 ya da sonraki düzeltme |
| `staffNoFreeExtras` açıkken ekstrayı ayrı ödeyip ana ürünü puanla alma | Bugün ek ücretli seçenekli kalem bütünüyle reddedilir (`STAFF_NOT_ALLOWED`). | Sonraki tur |
| Şube bazında personel puanı düzenleme arayüzü | Ayar ve API var (`PUT /pos-admin/staff-points/items/:id` şube puanıyla); panelde şube seçimi yok. | Sonraki tur |
| Kişiye bölmede sürükle-bırak | Kalemler kişilere dokunarak atanıyor. | Sonraki tur |
| Panelde ödenmiş, kapanmış adisyondan kalem çıkarma | Toplam ödenenin altına düşer (`TICKET_OVERPAID`); önce iade yapılmalı. | Bilinçli; değişmez |
| İade edilmiş adisyonu yeniden açma | İade belgesi ve RETURN kaydıyla çelişir (`POS_REOPEN_REFUNDED`). | Bilinçli; değişmez |
| Kart iadesi cihazda reddedilirse otomatik yeniden deneme | Belge durur, ekranda "elle iade" uyarısı (`refundIssues`); kasiyer cihazda elle iade eder. | POS-9 |
| Stoğa alınmadan iadede satış kaydında adet | Adet 0 yazılır (stok dönmez); iade edilen adet notta ve iade belgesinde. | Bilinçli |
| Ortalamadan cari/ikram hariç tutma | Ayar saklanıyor; adisyon ortalaması raporu POS-8'de. | POS-8 |
| Tükendi sayacı (kalan adet) | Panelde kalem geri alınınca sayaç geri düşmez. | Sonraki tur |
| Sadakat kazanımının iadede geri alınması | Asıl kazanım silinmez; iade fişine bağlı `ADJUST` hareketiyle düşülür. | Bilinçli |
| "Puan ile satışlar" raporunda müşteri puanı | Rapor yalnız personel puanı (Kardo'da da Çalışan Raporları altında); müşteri puanı kullanımı sadakat hareketlerinde ve "Loyalty ürünleri"nde. | Bilinçli |
| D·A1 "POS entegrasyon tipi" (Yok/Ingenico/Hugin) | ÖKC entegrasyonu. | POS-9 |
| Yöntemin `printReceipt` bayrağıyla bağımsız çıktı | POS-6 kapanış kuralıyla önceliği tanımlı değil. Çift fiş üretmemek için masa ve hızlı satış kuralları korunuyor. | Yazdırma politikası netleşince |
| Panelde tekrar yazdırma | Panelin yazıcı hedefi tanımlanmadı. Kasadaki tekrar yazdırma kullanılabilir. | POS-6 panel bağlantısı |
| Pakette yönteme göre çekmece, parçalı tahsilat, cari ve iade | Paket sürücüsü tek kanal ve tek doğrulanmış toplam sağlıyor. Yöntem eşlemesi ve iade sözleşmesi yok. | POS-7 |
| Paket mutfağı, kurye ve mali belge sürücüleri | Paket ödeme kaydı bağlandı. Bu dış bağlantılar ödeme birleşiminin kapsamını aşıyor. | POS-6/7/9 |
| Veritabanı ve test sitesi doğrulaması | Bu çalışma ortamında bağlantı ve port açma yok. Komut ve adımlar yukarıda. | Yönetici |
| Hazır "Ödenmez" ve "Sadakat" sistem yöntemleri, adı kilitli | Türler var, yöntem panelde eklenir (demo verisi ekler); hazır gelmez, adı değiştirilebilir. | Sonraki tur |

## POS-6 ve sonraki aşamalar için notlar

- Kapanış fişi ve çekmece işlemlerini sunucu yönetir. Ekranda ikinci bir tetik eklenmemeli.
- **Bekleyen ödemeler:** `GET /pos/payments/pending` (`tickets.service.ts` `pendingPayments`). Cihaz köprüsü bağlanınca bekleyen ödeme sonuçları buradan izlenebilir.
- **Kart terminali arayüzü:** `apps/api/src/pos/card-terminal.ts` (`CardTerminal`, `TerminalResult`, `CARD_TERMINAL` belirteci) ve `card-terminal-drivers.ts` (`FakeCardTerminal` kuyruğu, `cardTerminalFromEnv`) köprü sözleşmesi için örnek: işlem dışında çağrı, kimlikle tekil istek, sonucun ikinci işlemde uygulanması, sürücü seçimi ve üretimde sahte sürücünün reddi.
- Taslak şartı `payRequiresSaved` ve `settleDrafts` ile, bekleyen marş şartı `PosKitchenService.hook` ile denetlenir.
- **"Tekrar yazdır":** panel fiş ayrıntısında yer tutucu, sunucu `printable: false` döner (`panel-tickets.service.ts` `detail`; `PosReceiptActions.tsx`).
- Müşteri ekranı son banka karekodunu bekleyen ödeme kaydından okur. İptal ve süre aşımı karekodu kaldırır.

## Bilinen eksikler

- Gerçek ödeme cihazı ve banka QR'ı yok; üretimde `CARD_TERMINAL_DRIVER=none`.
- Mali fiş (kısmi ödemede tek fiş dahil) POS-9'da.
- Cari tahsilatın kasa kapanışına yansıması ve ortalama ayarlarının raporu POS-8'de.
- Personel PIN'i ve sadakat SMS kodunda yanlış deneme sayacı kalıcı değil.

## Testler

- **Birim (API):**
  - `src/pos/split.spec.ts`: 1/n kuruşu, 2–999, özellik testleri (Σ pay = kalan, ara ödemeyle yeniden bölme), kalem payı, `LINE_PAID`, üç biçimin indirimli/servisli adisyonda kapanması, paylaştırma, iade dağıtımı.
  - `src/pos/card-terminal-drivers.spec.ts`: sürücü seçimi, kuyruk, tekil çekim, QR, `none`.
  - `src/pos/pos5-kinds.spec.ts`: cari limiti, vade, şube puanı, günlük puan, kalem payı.
  - `src/pos/mirror.spec.ts`: satış kaydına ödeme durumu ve payların yansıması.
- **API e2e** (`apps/api/test/`, yardımcı `pos5-kit.ts`):
  - `pos-payments.e2e-spec.ts` (12): kısmi nakit, para üstü, yemek kartı ve mobil, sıralama, ITEMS ve `LINE_PAID`, bahşiş, indirimli tam ödeme, `POS_TICKET_PAID`/`TICKET_OVERPAID`, `CLOSE` ve taslak, cihaz doğrulaması/yetki/terminal rolü, satış kaydı ve "tutar hatalı" listesi.
  - `pos-split.e2e-spec.ts` (4), `pos-refund.e2e-spec.ts` (2), `pos-unpaid.e2e-spec.ts` (3), `pos-balance-guard.e2e-spec.ts` (3).
  - `pos-payment-concurrency.e2e-spec.ts` (7): eşzamanlı ödeme, sahte terminal zaman aşımı ve "Kontrol et", banka QR, ödeme silme ve cihazda iptal, düzeltme, yeniden açma, panel bağlamı.
  - `pos-account-limit.e2e-spec.ts` (7), `pos-loyalty-pay.e2e-spec.ts` (7), `pos-staff-points.e2e-spec.ts` (5), `pos-panel-tickets.e2e-spec.ts` (8), `pos-payment-reports.e2e-spec.ts` (7).
- **Web:**
  - `pages/pos/payment/paymentModel.test.ts`: 1/n, tuş takımı, bahşiş, para üstü, kalem seçimi, F-tuşları, görünürlük.
  - `pages/pos/payment/PaymentScreen.test.tsx`: kısmi nakit, 1/2 bölme ≤ 4 dokunuş, 1/n sınırları, kalem bazlı, bahşiş, fazla tutar, ödeme silme, cari limiti, ödenmez, F-tuşu, `confirmPayment`, `CLOSE`, yeniden deneme, iade, terminal bekleme (sahte saat).
  - `pages/panel/pos/posPayments.test.tsx`: yöntem bayrakları ve kısayol, ödeme ayarları, personel puanları, cüzdanlar, ödeme raporları.
  - `pages/staff/myStaffPoints.test.tsx`: `/m/puanim` ve QR onayı.
  - `pages/panel/receipts.test.tsx` "POS fişi: panelden düzeltme (POS-5)".
