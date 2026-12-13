# Kendi satış ekranımız: POS-1 … POS-10 planı

Tarih: 13 Aralık 2026. Durum: plan (kod yok). Bu belge "kendi satış ekranı
aşamaları"nın (S19; `docs/asama-38.md` 208 ve 257, `docs/asama-50.md` 259 ve
308, `docs/asama-57.md` 20) tek kaynağıdır. Hedef: rakip Kardo'nun satış
ekranındaki her özelliği karşılamak ve her aşamada somut olarak daha iyisini
vermek. Kardo'dan kod, metin ya da görsel alınmaz; kayıtlar yalnız özellik ve
fikir kaynağıdır.

## 0. Kaynaklar ve sınırlar

- **Kardo canlı kayıtları (`canli-envanter/`, `yeni-panel/00-site-semasi.md`)
  ve `site-semasi-eslesme.md` bu planı yazan oturumun erişebildiği hiçbir
  depoda yok** (`isletmekontrol`, `Justgida-yonetim-ap` ve tüm dalları
  tarandı). Önceki aşamalar bu dosyaları "salt okunur" diye anıyor; dosyalar
  Onur'un bilgisayarında. Bu yüzden envanter üç kaynaktan kuruldu ve her
  maddenin kaynağı yazıldı:
  - **[B] Belge:** depodaki aşama belgelerinde Kardo'dan gelen ya da Kardo'da
    görülen alan, rapor ve davranış (satır numarasıyla).
  - **[A] APK notu:** 12 Aralık 2026'daki Kardo HR/POS/Boss APK fikir
    incelemesinin özeti (POS bir WebView kabuğu; adisyon sunucuda ÖKC'ye
    kilitleniyor; POS uzaktan onay; adisyon kilidi). Asıl rapor
    (`kardo-apk-analiz.md`) Onur'un bilgisayarında.
  - **[G] Görev listesi:** ürün sahibinin istediği ama kayıtla
    doğrulanamayan madde. "Kardo'da görülemedi" kuralı geçerlidir: davranışı
    kendi tasarımımızla yaparız.
- **Açık iş (POS-1 başlamadan):** canlı kayıtlar bu depoya
  `docs/kardo/` altına (yalnız özellik notu olarak) konursa §2 envanteri
  onlarla karşılaştırılır ve eksik madde varsa ilgili aşamaya eklenir. Bu,
  planın tek bilinen boşluğudur.
- **Güncelleme (POS-2, 13 Aralık 2026):** kayıtlar artık uzak depoda
  `kardo-kayitlari` dalında (`docs/kardo-kayitlari/`: `canli-envanter/`,
  `yeni-panel/00-site-semasi.md`, `site-semasi-eslesme.md`). Dal ana dala
  birleştirilmez, salt okunur okunur. POS-2 kendi kapsamını bu kayıtlarla
  karşılaştırdı (§2 KP-47 … KP-55 ve POS-2 bölümü). Sonraki her aşama kendi
  ekranlarını aynı dalda karşılaştırmalıdır.

## 1. Bugünkü temel (keşif özeti)

### Yığın ve komutlar

| Parça | Ne |
| --- | --- |
| API | NestJS 11, Prisma 6.19, PostgreSQL 16, TypeScript 5.7, class-validator. Para her yerde tam sayı kuruş, miktar `Decimal`. |
| Web | Vite + React, MUI 7, react-query 5; testler vitest 3 + Testing Library + jsdom (`web/src/test/fakeApi.ts`). Playwright yok. |
| Mobil | Expo 58 / expo-router (`apps/mobile`, ayrı kilit dosyası), jest-expo. |
| Kasa ajanı | Bağımlılıksız Node 20, `node --test`. |
| API testleri | jest 29 + ts-jest + supertest. `unit` (src/**/*.spec.ts) ve `db` (test/*.e2e-spec.ts) projeleri. `TEST_ADMIN_URL` ile `isletme_test` veritabanı sıfırdan kurulur, RLS'li `isletme_app_test` rolüyle çalışır. Yerelde `npm run test:local`. |
| Komutlar | `npm run typecheck`, `npm test`, `npm run build` (kökte); `npm run prisma:generate -w apps/api`; mobilde `npm run typecheck && npm test`. Lint aracı yok. |
| CI | `.github/workflows/ci.yml`: api (postgres servisli typecheck + test), web (typecheck, test, build), mobile, deploy (kurulum ve felaket provası). |

### Satış ekranının dayanacağı parçalar

| Alan | Var olan | POS'ta nasıl kullanılır |
| --- | --- | --- |
| Satış yazma | `Sale`, `SaleItem`, `SalePayment`, `SaleRemovedItem`, `SaleVoidPayment`, `SalePriceChange` (schema.prisma 1564–2020); `sales/sales-writer.ts` (`upsert`), `status OPEN` açık adisyon | POS her adisyonu aynı yoldan yazar. Raporlar, şüpheli işlem, stok düşümü, sadakat ve prim değişmeden çalışır. |
| Satış kancaları | `sales/sales-hooks.ts` (`registerSalesHook`): stok düşümü (`stock/stock-sales.service.ts`), sadakat puanı (`loyalty/loyalty-sales.service.ts`) | POS ayrıca kanca yazmaz. |
| Kaynak türleri | `SalesSourceKind {FILE, API, PULL}`, `SalesSource`, `SalesSourceEvent` | Yeni tür `POS`: şube başına bir sistem kaynağı. |
| Ürün ve reçete | `ProductCategory` (rapor kategorisi), `StockRecipe` (MENU/SEMI, `productKey`, `salePrice`), `StockRecipeGroup` / `StockRecipeOption` (zorunlu, varsayılan, ek fiyat, `saleKey`), `StockProduct` (barkod) | Satış kataloğu reçeteye `productKey` ile bağlanır; opsiyon `saleKey` ile reçete seçeneğine eşleşir. |
| Eşlemeler | `PosMapping` (ürün, kategori, KDV, ödeme, personel) | Dış kasadan POS'a geçişte ad eşlemesini taşımak için. |
| Kasa ve gün sonu | `CashClosing`, `ClosingPaymentLine`, `ManualRevenue` (47. aşama), `PosDayClose` (Z), kör sayım `CountSession` | POS kasa vardiyası kapanışı bu formu kendiliğinden doldurur. |
| Ödeme yöntemleri | `SalePaymentMethod {CASH, CARD, MEAL_CARD, ONLINE, OTHER}` + kasadaki ad; `ClosingPaymentLine`; gider ödeme yöntemleri (arşiv görünümü 57. aşamada) | Site şeması satır 86 POS-1'de "var" olur. |
| Müşteri ve sadakat | `LoyaltyMember`, `LoyaltyRedeemCode` (SMS ya da kart kodu), `LedgerParty` (cari) | Adisyona müşteri, ödül kullanımı, açık hesap. |
| Cihaz | `KioskDevice` (eşleme kodu + belirteç) | Satış terminali aynı desenle eşlenir. |
| Sağlayıcı deseni | Arayüz + DI simgesi + `xFromEnv(env)`; sahteler üretimde reddedilir (`billing/payment-provider.ts`, `billing/invoice-provider.ts`, `finance/e-belge/einvoice-provider.ts`, `phone/sms.ts`) | ÖKC, kart terminali, yazıcı, e-belge, platform siparişi aynı desenle. |
| Yetki ve modül | `access/permissions.ts`, `access/role-templates.ts`, `modules/modules.ts`, `billing/pricing.ts`; web `lib/permissions.ts`, `lib/modules.ts` | Yeni `POS` modülü ve `POS_*` yetkileri. |
| RLS | Her kiracı tablosunda `account_id` + `FORCE ROW LEVEL SECURITY` + `tenant_isolation`; `test/rls-coverage.e2e-spec.ts`; `db/tenant-filter.ts` `TENANT_MODELS` | Her yeni POS tablosu aynı kurala uyar. |
| Çevrimdışı | Web PWA yalnız kabuk önbelleği (`web/public/sw.js`), `OfflineBanner`; veri kuyruğu yalnız kasa ajanında (`apps/kasa-ajani/src/queue.js`) | POS-10'da veri kuyruğu. |
| Gerçek zamanlı | Yok (yalnız react-query yoklaması) | POS-3'te SSE. |

**Yok olanlar:** satış kataloğu (menü), masa ve bölüm modeli, canlı adisyon
modeli, yazıcı, mutfak istasyonu, ÖKC, kart terminali, kurye, gerçek zamanlı
kanal, çevrimdışı veri kuyruğu.

## 2. Kardo satış ekranı envanteri

Kod (KP-nn) izlenebilirlik tablosunda (§5) aşamaya bağlanır.

### Masa ve salon
- KP-01 Masa adı ve bölümü, masa planı [B asama-38.md:29-30; G plan çizimi]
- KP-02 Kişi sayısı (kuver) [B asama-38.md:30, 135]
- KP-03 Masa geçmişi: masa başına ciro, fiş, kişi, ortalama, oturma süresi [B asama-38.md:136; derinlik-satislar.md:4-7]
- KP-04 Masasız satış (Take Away) [B asama-57.md:13]
- KP-05 Masa taşıma ve birleştirme [G]

### Adisyon
- KP-06 Açık adisyon, açılış ve kapanış zamanı, açık kalma süresi [B asama-38.md:28, 38-40, 129]
- KP-07 Adisyonda garson (personel) [B asama-34.md:47, 70-72]
- KP-08 Cihaz (kasa, el terminali) [B asama-38.md:38]
- KP-09 İş günü (gece yarısını geçen şube) [B asama-38.md:86-108]
- KP-10 Kalem notu [B asama-38.md:44]
- KP-11 Adisyon kilidi (aynı adisyonu iki cihazın değiştirmemesi; ÖKC'ye gönderilen adisyonun kilitlenmesi) [A]
- KP-12 Hesap bölme [G]

### Ürün, opsiyon, porsiyon, menü
- KP-13 Kategori, ürün, kod, KDV oranı [B asama-7.md:99; asama-34.md:46, 63]
- KP-14 Ürün opsiyonları / seçim grupları (zorunlu, isteğe bağlı, varsayılan, ek fiyat), opsiyonun ayrı satır gelmesi [B asama-50.md:35-39, 89-90]
- KP-15 Porsiyon (boy) [B asama-50.md:35 "Boy" grubu; G]
- KP-16 Set menü: menü slotu ve alternatif grup, "menü içinde satıldı" [B asama-50.md:259; asama-38.md:42]
- KP-17 Menü ürünü detayı ve ürün opsiyonları sayfaları (K1, K7) [B asama-50.md:308-309]
- KP-18 Seçim grubu, ürün opsiyonu, menü bileşeni, opsiyon raporları (dört rapor) [B asama-38.md:208]
- KP-19 Fiyat değişikliği kaydı (eski/yeni, kim, neden) [B asama-38.md:58-66, 138]
- KP-47 Seçim grubunda soru metni, tekli/çoklu seçim, seçenek başına "aktif" (tükendi), aynı seçeneğin birden çok kez seçilmesi [K yeni-panel/01-pos-menu.md:167-210; canli-envanter/01-pos-ayarlari.md:119-123]
- KP-48 Set menü slotu: yeniden kullanılabilir slot, kaynak kategoriden bileşen, tekrar seçim, bileşen başına aktif ve ek fiyat, bileşen menü ürünü olamaz [K yeni-panel/01-pos-menu.md:134-165]
- KP-49 Grup ve slotu kopyalama, arşivleme, sürükleyerek sıralama; grubun kullanıldığı ürünler [K yeni-panel/01-pos-menu.md:169-205]
- KP-50 Menü ürününde KDV ve stok bileşenlerden; maliyet aralığı (opsiyon gruplarına göre en az–en çok) [K yeni-panel/01-pos-menu.md:57-73; 05-muhasebe-kayitlar.md:190-198]
- KP-51 Ön tanımlı (hazır) notlar [K yeni-panel/02-pos-satis-ayarlari.md:222-238]
- KP-52 Satış adetlerinde "Menü içinde" ve "Menü ek ücreti" sütunları [K yeni-panel/08-raporlar.md:24-37]
- KP-53 Fiş/mutfak şablonunda "seçenekleri göster", "notları göster"; menü ürününü tek satırda basma; menü bileşenlerini istasyonlara yönlendirme [K yeni-panel/10-ek-numarator-fis-sablonlari.md:76, 89; 09-ust-duzey-loyalty-ai-ayarlar.md:133]
- KP-54 Satış ekranı ayarları: "ürün eklendikten sonra detayda kal", "adetli seçimde opsiyon adedini dağıt", "personel ücretsiz ekstra alamaz" [K yeni-panel/09-ust-duzey-loyalty-ai-ayarlar.md:133]
- KP-55 İkram/atık/iptal/indirimde not zorunluluğu ayarı [K yeni-panel/09-ust-duzey-loyalty-ai-ayarlar.md:136]

  [K] = `kardo-kayitlari` dalındaki canlı inceleme kaydı (dosya:satır).

### İkram, iptal, iade, indirim
- KP-20 İkram (kalemde; liste değeriyle, ciroya girmez) [B asama-38.md:35, 42, 140]
- KP-21 Kalem silme: neden, silen, zaman, mutfağa gitti mi, zayi [B asama-38.md:46-49, 137]
- KP-22 Adisyon iptali, iptal notu, iptal eden; kapandıktan sonra iptal [B asama-38.md:37; asama-37.md:11-31]
- KP-23 İade (RETURN fişi) [B asama-7.md:88-105; asama-37.md]
- KP-24 İndirim: fiş ve kalem indirimi, indirim adı ve nedeni [B asama-38.md:36, 44, 139]
- KP-25 Servis bedeli (toplama dahil) ve bahşiş (dahil değil) [B asama-38.md:33-34]

### Ödeme
- KP-26 Ödeme tipleri: nakit, kart, yemek kartı (Multinet vb.), online, diğer, kasadaki ad [B asama-7.md:114-115; asama-34.md:48]
- KP-27 Bir fişte birden çok ödeme (parçalı ödeme) [B asama-7.md:116; G]
- KP-28 Kart ödemesi ayrıntısı: banka, onay kodu, terminal, batch, son 4 hane [B asama-38.md:51-56]
- KP-29 Bekleyen, geçmeyen, silinen ödeme [B asama-38.md:51-56]
- KP-30 Ödeme yöntemlerinin kasadaki karşılığı (site şeması satır 86) [B asama-57.md:20]
- KP-31 Sadakat: ödül kullanımı (SMS/kart kodu), iptalde puanın geri alınması [B asama-55.md:91-97]

### Paket, gel-al, kurye, kanal
- KP-32 Satış kanalı ve satış türü (salon, paket, gel-al, platform adı) [B asama-38.md:31-32]
- KP-33 Paket servis ve kurye [G]
- KP-34 Platform siparişleri (Yemeksepeti vb. ödeme/kanal adı olarak görülüyor) [B asama-7.md:66; G entegrasyon]

### Mutfak ve yazıcı
- KP-35 Mutfağa gönderim (kalemde "mutfağa gitti") [B asama-38.md:47]
- KP-36 Mutfak fişi, KDS, yazıcı [G]

### Kasa ve gün sonu
- KP-37 Z raporu (Z no, toplam, fiş sayısı, nakit, kart) ve kasayla mutabakat [B asama-34.md:55-59, 77-86]
- KP-38 Kasa açılışı, gün sonu kapanışı, kör sayım [B asama-47.md:71-125; asama-33.md; G kasa aç/kapa]
- KP-39 Gün sonu: açık adisyon kontrolü [B asama-38.md:251-253 "yapılmadı" listesi; G]

### Mali cihaz ve belge
- KP-40 ÖKC / yazarkasa: adisyonun ÖKC'ye gönderilip kilitlenmesi [A]
- KP-41 e-Arşiv / e-Fatura kesme [G; giden e-belge bugün yalnız abonelik faturasında]

### Yetki, onay, çalışma biçimi
- KP-42 POS uzaktan onay (iptal, ikram, indirim için yöneticinin onayı) [A]
- KP-43 Şüpheli işlem kuralları (iptal, kapandıktan sonra iptal, iade, yüksek indirim) [B asama-37.md:11-31]
- KP-44 Çevrimdışı çalışma [G]
- KP-45 POS'un web kabuğu (tarayıcı + uygulama kabuğu; el terminali) [A; B asama-38.md:38]
- KP-46 Fiyat listesi / şubeye göre fiyat [G]

## 3. Mimari kararlar (her aşamada geçerli)

1. **Tek yazma yolu.** Canlı adisyon kendi tablolarında tutulur (`PosTicket`
   ailesi); her değişiklikte aynı işlemde `sales-writer.upsert` ile `Sale`
   (`status OPEN`, `externalId = ticket.id`, kaynak türü `POS`) güncellenir,
   kapanınca `COMPLETED`. Böylece 38. aşamanın yirmi raporu, şüpheli işlem,
   stok düşümü ve sadakat kancaları hiç değişmeden POS satışını görür.
2. **Komut + sürüm.** Her değişiklik bir komuttur
   (`POST /pos/tickets/:id/commands`): istemci `clientOpId` (UUID) ve
   bildiği `version`'ı gönderir. Aynı `clientOpId` ikinci kez uygulanmaz
   (çevrimdışı kuyruğun temeli); sürüm tutmazsa `409 TICKET_VERSION` ve
   güncel adisyon döner. Her komut `PosTicketEvent` olarak saklanır (denetim
   izi, geri alma, uzaktan onay).
3. **Ayrı klasörler.** API `apps/api/src/pos/` (var olan `pos-hub/` dış kasa
   bağlantısıdır, karıştırılmaz), `pos.parts.ts` ile `app.module.ts`'e tek
   satır. Web: tam ekran satış ekranı `/satis` (panel kabuğunun dışında,
   `web/src/pages/pos/`), ayarlar `/panel/satis-ekrani/*`
   (`web/src/pages/panel/pos/`).
4. **Modül ve yetki.** Yeni ücretli modül `POS` ("Satış ekranı", `SALES`
   ister, varsayılan kapalı). Yetkiler aşama aşama eklenir:
   `POS_SELL` (satış yap), `POS_MANAGE` (katalog, masa planı, ayar),
   `POS_DISCOUNT`, `POS_TREAT`, `POS_VOID` (kalem silme/iptal),
   `POS_REFUND`, `POS_PRICE_OVERRIDE`, `POS_APPROVE` (onay verir),
   `POS_CASH_DRAWER` (kasa aç/kapa, para giriş/çıkış), `POS_DELIVERY`.
   Kapsam `ABR`. Hazır roller: garson `POS_SELL`; kasiyer + `POS_CASH_DRAWER`;
   şube müdürü hepsi.
5. **Personel girişi.** Terminal `KioskDevice` desenine benzer bir eşleme
   koduyla bağlanır (`PosTerminal`); personel terminalde 4–6 haneli PIN ya da
   QR kartla geçer (kiosk giriş-çıkışındaki kişi doğrulaması yeniden
   kullanılır). Kim, hangi cihazda, ne yaptı her komutta yazılır.
6. **Gerçek dünya sağlayıcıları arayüz arkasında, sahtesiyle.** `FISCAL_DRIVER`,
   `CARD_TERMINAL_DRIVER`, `PRINT_DRIVER`, `DELIVERY_PLATFORM_DRIVER`,
   `CALLER_ID_DRIVER`; çıkış e-belgesi için 55. aşamanın entegratör ayarı.
   Varsayılan geliştirmede `fake`, üretimde `none`; sahte sürücü üretimde
   reddedilir (var olan `PAYMENT_DRIVER` kuralı gibi).
7. **Para.** Kuruş, tam sayı; yuvarlama tek yerde (`pos/money.ts`), KDV
   dahil fiyat, KDV kalem başına ayrıştırılır. Hesap bölmede kalan kuruş son
   parçaya.
8. **Göç adları.** POS göçleri `20270301xxxxxx_pos_N_...` bandında; 53–56
   paketleri bugünkü sonun (`20270127000400`) hemen arkasındaki bandı
   kullanır, POS onların önüne düşmez.

## 4. Aşamalar

Her aşama ana daldan açılan tek dal (`pos/NN-ad`) ve tek PR'dır; birleşince
ürün kararlı kalır (modül kapalıyken hiçbir ekran ve uç görünmez; açıkken
o aşamanın yaptığı her akış uçtan uca çalışır). Her aşama kendi
`docs/pos-N.md` belgesini, README satırını, demo verisini ve yetki
tablosunu getirir. Ortak test kuralı: API `db` e2e testleri (RLS kapsamı
dahil), birim testleri (para, bölme, durum makinesi), web vitest ekran
testleri; uçtan uca senaryo için API e2e'de "terminal → adisyon → ödeme →
Sale → rapor" zinciri.

### POS-1: Satış ekranı temeli, katalog, hızlı satış
- **Kapsam:** `POS` modülü ve `POS_SELL`, `POS_MANAGE`; terminal eşleme ve
  PIN girişi; satış kataloğu (kategori, ürün, fiyat, KDV, renk/sıra, barkod,
  şubeye göre fiyat ve satışa kapalı); ödeme yöntemleri ve kasadaki
  karşılıkları; masasız hızlı satış (ürün ekle, adet, nakit/kart/yemek
  kartı tek ödeme, para üstü, fiş kapat).
- **Kardo:** KP-04, KP-07, KP-08, KP-09, KP-13, KP-19, KP-26, KP-30, KP-45, KP-46.
- **Veri:** `PosTerminal`, `PosStaffPin`, `PosMenuCategory`, `PosMenuItem`
  (`productKey` → `StockRecipe`/`SaleItem` bağı, `categoryId` →
  `ProductCategory`), `PosMenuItemPrice` (şube, geçerlilik),
  `PosPaymentMethod` (tür, ad, `ClosingPaymentLine` bağı, arşiv),
  `PosTicket` (durum OPEN/PAID/CANCELLED, `version`, `businessDate`),
  `PosTicketLine`, `PosTicketPayment`, `PosTicketEvent`;
  `SalesSourceKind` + `POS`. Fiyat değişince `SalePriceChange` yazılır.
- **API:** `/pos/terminals` (eşle, kaldır), `/pos/session` (PIN), `/pos/menu`
  (CRUD + `GET /pos/menu/terminal` önbelleklenebilir paket), `/pos/payment-methods`,
  `/pos/tickets` (aç, komut, kapat).
- **Ekran:** `/satis` (sol kategori, orta ürün ızgarası, sağ adisyon; dokunmatik,
  klavye kısayolları, barkod okutma); `/panel/satis-ekrani/katalog`,
  `/odeme-yontemleri`, `/terminaller`.
- **Kabul:** hızlı satış kapanınca Satışlar, Fişler ve 38. aşama raporlarında
  aynı saniyede görünür; stok düşümü ve sadakat kancası çalışır; aynı
  `clientOpId` iki kez gönderilince tek kalem oluşur; modül kapalıyken uçlar
  `403 MODULE_DISABLED`; site şeması satır 86 "var".
- **Testler:** e2e `pos-catalog`, `pos-quick-sale` (Sale/SaleItem/SalePayment
  alanları, kaynak türü POS, stok hareketi SALE), `pos-terminal` (eşleme,
  PIN kilidi 5 hatada), RLS; birim `money.spec.ts`; web `PosScreen.test.tsx`.
- **Bağımlılık:** yok (ana dal).
- **Kardo'dan iyi:** tek katalog reçeteye bağlı, maliyet ve kâr marjı ürün
  kartında görünür; fiyat değişikliği kendiliğinden kayıtlı ve raporlu;
  terminal kaybolursa panelden tek tıkla kaldırılır.

### POS-2: Opsiyon, porsiyon, set menü
- **Durum:** yapıldı (`docs/pos-2.md`, dal `pos/02-secenekler`).
- **Kapsam:** seçim grupları (zorunlu ya da isteğe bağlı, tekli/çoklu, en
  az/en çok, tekrar seçim, varsayılan, ek fiyat, soru metni, seçenek başına
  açık/tükendi), porsiyon (boy) grubu, hazır notlar, set menü (yeniden
  kullanılabilir bölümler, alternatif grup, bileşen fiyat farkı, kaynak
  kategori, tekrar seçim), menü ürünü detayı (seçim grupları, bölümler,
  maliyet aralığı); dört opsiyon raporu; POS-1'den kalan ürün sürükle-sırala.
- **Kardo:** KP-10, KP-14, KP-15, KP-16, KP-17, KP-18, KP-47, KP-48, KP-49,
  KP-50, KP-51, KP-52 (yalnız "Menü içinde"; "Menü ek ücreti" menü
  bileşenleri raporunda). KP-53 → POS-6, KP-54 ve KP-55 → POS-4.
- **Veri:** `PosOptionGroup` (tür OPTION/PORTION), `PosOption` (`saleKey` →
  `StockRecipeOption.saleKey`), `PosMenuItemOptionGroup`, `PosSetMenuSlot`,
  `PosSetMenuSlotItem`, `PosSetMenuItemSlot` (alternatif grup),
  `PosNotePreset`; `PosMenuItem.kind` (ITEM/SET); `PosTicketLine.parentLineId`,
  `kind`, grup/seçenek/bölüm adları, `priceDelta`, `unitQuantity`,
  `configKey`, `asSaleLine`; `SaleItem.inBundle` dolar.
- **API:** `/pos/option-groups` (+ `stock-options`, `copy`, `order`),
  `/pos/set-slots`, `/pos/note-presets`, `PUT /pos/menu/items/:id/option-groups|set-slots`;
  komutlar `ADD_ITEM` seçimlerle, `UPDATE_LINE`, `SET_NOTE`; rapor türleri
  `option-sales`, `product-options`, `set-components`, `option-groups`.
- **Ekran:** ürün dokununca seçim penceresi (zorunlu grup tamamlanmadan
  ekle düğmesi kapalı, varsayılanlar seçili, son seçim), set menü adım
  adım; kalem düzenleme ve not; panelde Seçenekler sayfası (gruplar,
  menü bölümleri, hazır notlar) ve katalogda grup/bölüm bağlama.
- **Kabul:** zorunlu seçim olmadan kalem eklenemez; set menü satışı stokta
  her bileşenin reçetesini düşer; opsiyon raporu seçenek başına adet ve ek
  ciroyu verir.
- **Testler:** e2e `pos-options` (yönetim kuralları, fiyat, birleştirme,
  stok düşümü, dört rapor, yalıtım), birim `selection.spec.ts` (seçim
  doğrulayıcı, paylaştırma), `mirror.spec.ts`; web seçim ve menü pencereleri,
  panel sayfaları.
- **Bağımlılık:** POS-1.
- **Kardo'dan iyi:** seçeneğin maliyeti stok reçetesinden ve grup
  listesinde görünür; set menüde de maliyet aralığı; slot ve grup
  bileşeninde kendi seçim grubu (Kardo'da set menüye grup bağlanamıyor);
  şubede satışa kapalı bileşen menüde kendiliğinden gizlenir; bölümün
  kullanıldığı menüler görünür; hazır notlar sıralanır; dört rapor
  dönemdeki satışla birlikte (Kardo'nun "Opsiyon raporları" yalnız tanım);
  seçilme oranı ve grup içi pay.

### POS-3: Salon, masa planı, adisyon, canlı güncelleme
- **Kapsam:** bölümler ve masalar, sürükle bırak plan düzenleyici, masa
  durumu (boş, dolu, hesap istendi, uzun süredir açık), adisyon açma,
  kişi sayısı, garson atama, adisyon kilidi (düzenleme kirası), canlı
  güncelleme; adisyonu olmayan masaların listesi.
- **Kardo:** KP-01, KP-02, KP-03, KP-06, KP-11 (cihazlar arası kısım).
- **Veri:** `PosArea`, `PosTable` (konum, şekil, kapasite), `PosTicket.tableId`,
  `guestCount`, `waiterMembershipId`, `lockedByTerminalId`, `lockExpiresAt`.
  `Sale.tableKey` artık gerçek masa kimliğinden.
- **API:** `/pos/areas`, `/pos/tables`, `GET /pos/stream` (SSE, şube başına;
  Nest `@Sse`, yeni bağımlılık yok; bağlantı koparsa 5 sn yoklamaya düşer),
  `POST /pos/tickets/:id/lock|unlock`.
- **Ekran:** `/satis/salon` plan görünümü, `/panel/satis-ekrani/salon` düzenleyici.
- **Kabul:** iki terminal aynı adisyonu aynı anda değiştiremez (ikincisi
  "X'te açık, salt okunur" görür, kira 60 sn sonra düşer); masa durumu
  diğer terminale 2 sn içinde yansır; masa raporu gerçek masa listesini
  (hiç açılmayanlar dahil) gösterir.
- **Testler:** e2e `pos-tables`, `pos-lock` (eşzamanlı iki istek, 409),
  `pos-stream` (olay sırası); web plan düzenleyici.
- **Bağımlılık:** POS-1.
- **Kardo'dan iyi:** masada açık kalma süresi ve tutar plan üzerinde; uzun
  açık adisyon uyarısı; boş masa listesi (38. aşamada yapılamamıştı).

### POS-4: Adisyon işlemleri ve yerinde onay
- **Kapsam:** masa taşıma, masa birleştirme, kalem taşıma (adisyonlar arası),
  ikram, kalem silme (neden listesi, mutfağa gitti mi, zayi), adisyon iptali
  (kapandıktan sonra iptal dahil), fiş ve kalem indirimi (adlı indirimler,
  yüzde/tutar, üst sınır), servis bedeli, fiyat değiştirme; her işlem için
  yetki ya da eşik üstünde **yerinde onay** (yöneticinin PIN'i).
- **Kardo:** KP-05, KP-20, KP-21, KP-22, KP-24, KP-25, KP-43.
- **Veri:** `PosDiscount` (ad, tür, oran, üst sınır, yetki), `PosReason`
  (silme/iptal/ikram nedenleri), `PosApproval` (istenen işlem, isteyen,
  onaylayan, yöntem PIN/uzaktan, durum). Silinen kalem `SaleRemovedItem`'a,
  zayi stok zayi hareketine gider.
- **API:** komutlar `MOVE_TABLE`, `MERGE`, `MOVE_LINES`, `TREAT`, `REMOVE_LINE`,
  `VOID_TICKET`, `DISCOUNT`, `SERVICE_CHARGE`, `PRICE_OVERRIDE`;
  `/pos/discounts`, `/pos/reasons`, `/pos/approvals`.
- **Ekran:** adisyonda işlem menüsü; onay gerektiğinde PIN penceresi.
- **Kabul:** yetkisiz kişi ikram/iptal/indirim yapamaz, onayla yapar ve
  onaylayan kayda geçer; birleştirmede kalemler ve ödemeler kaybolmaz;
  şüpheli işlem kuralları POS satışında da tetiklenir; silinen ve zayi
  kalem raporlarda görünür.
- **Testler:** e2e `pos-ticket-ops` (her komut, yetki ve onay yolları),
  `pos-merge-move`; birim indirim hesaplayıcı.
- **Bağımlılık:** POS-3 (masa işlemleri), POS-1.
- **Kardo'dan iyi:** her işlem gerekçeli ve geri izlenebilir olay günlüğünde;
  silinen kalem şüpheli işlem kuralına bağlanır (38. aşamada yapılmamıştı);
  indirim üst sınırı role göre.

### POS-5: Ödeme, hesap bölme, iade
- **Kapsam:** parçalı ödeme (karışık yöntem), hesap bölme (eşit, kişiye,
  kaleme göre; bölünmüş parçaların ayrı ödenmesi), kısmi ödeme ve kalan,
  bahşiş, para üstü, yemek kartları, açık hesap (cari: `LedgerParty`),
  sadakat ödülü ve puan, kart terminali (sahte sürücü), ön hesap (yazdırmadan
  ekranda), iade (tam/kısmi, ödeme yöntemine göre), panelden fişe ödeme
  ekleme ve kalem kaldırma (38. aşamanın POS'a bıraktığı).
- **Kardo:** KP-12, KP-23, KP-25 (bahşiş), KP-26, KP-27, KP-28, KP-29, KP-31.
- **Veri:** `PosTicketSplit` (parça, kalem payları), `PosTicketPayment`
  durum (PENDING/SUCCESS/FAILED/VOIDED), terminal yanıt alanları
  (banka, onay kodu, son 4); iade `Sale.type RETURN` ile bağlı fiş.
- **Sağlayıcı:** `CardTerminal` arayüzü (`charge`, `void`, `refund`,
  `status`), `CARD_TERMINAL_DRIVER=fake|none`; sahte sürücü onay, ret,
  zaman aşımı sonuçlarını sırayla verir (testler için kuyruk).
- **Kabul:** kuruş kaybı olmadan bölme (kalan kuruş son parçaya);
  geçmeyen kart ödemesi fişi kapatmaz ve ciroya girmez; iade stoğu
  (`restockReturns`) ve sadakati geri alır; cari ödemede cari bakiyesi artar.
- **Testler:** birim `split.spec.ts` (özellik tabanlı: toplamlar her zaman
  eşit), e2e `pos-payments`, `pos-refund`, `pos-split`; web ödeme ekranı.
- **Bağımlılık:** POS-1; hesap bölme kaleme göre için POS-3.
- **Kardo'dan iyi:** kaleme göre bölmede parçalar QR ile müşterinin
  telefonunda gösterilebilir (ödeme değil, döküm); kart terminali yanıtı
  fişe kendiliğinden işlenir; bekleyen ödeme ekranda ayrı durur.

### POS-6: Mutfak, istasyonlar, KDS ve yazıcı
- **Kapsam:** mutfağa gönder (tümü / seçili / "bekle" kursları), istasyon
  yönlendirmesi (ürün/kategori → istasyon), mutfak fişi, iptal fişi, ön hesap
  ve adisyon fişi şablonları, ekrandan mutfak (KDS: sıra, süre, hazır, servis
  edildi, geri çağır), yazıcı yönetimi ve yazdırma kuyruğu.
- **Kardo:** KP-35, KP-36.
- **Veri:** `PosStation`, `PosStationRoute`, `PosPrinter` (bağlantı türü,
  ajan, kâğıt genişliği), `PosPrintJob` (durum, deneme), `PosKitchenItem`
  durumları; `PosTicketLine.sentToKitchenAt`, `course`.
- **Sağlayıcı:** `PrintDriver` arayüzü; `PRINT_DRIVER=fake` (iş "basıldı"
  olur, içerik metin olarak saklanır ve panelde ön izlenir). Gerçek basım
  yerel kasa ajanına eklenecek ESC/POS çıkışı ile (aşağıdaki "gerçek
  entegrasyona kalanlar").
- **Ekran:** `/mutfak` (KDS, büyük yazı, dokunmatik), `/panel/satis-ekrani/yazicilar`.
- **Kabul:** her kalem tek kez ve doğru istasyona gider; mutfağa gitmiş kalem
  silinince iptal fişi çıkar ve kalem zayi sorulur; basılamayan iş yeniden
  denenir ve terminalde uyarı olur.
- **Testler:** e2e `pos-kitchen` (yönlendirme, iptal fişi), birim fiş
  şablonu (metin çıktısı anlık görüntü); web KDS.
- **Bağımlılık:** POS-1 (POS-2 ile opsiyonlar fişe yazılır, POS-4 ile iptal fişi).
- **Kardo'dan iyi:** KDS'de hazırlama süresi ölçülür ve ürün raporuna
  "ortalama hazırlama süresi" eklenir; yazıcı düşünce iş başka yazıcıya
  yönlendirilebilir.

### POS-7: Paket, gel-al, kurye ve platform siparişleri
- **Kapsam:** müşteri arama (telefon), adres defteri, paket ve gel-al
  adisyonu, hazırlanıyor/yolda/teslim durumu, kurye atama ve kurye hesabı
  (kuryedeki nakit), tahmini süre; platform siparişlerinin tek kutuda
  toplanması (kabul/ret, otomatik mutfağa gönderim); arayan numara (caller ID).
- **Kardo:** KP-32, KP-33, KP-34.
- **Veri:** `PosCustomer` (ya da `LoyaltyMember`/`LedgerParty` bağı; telefon
  karması 55. aşamadaki gibi), `PosAddress`, `PosDelivery` (kurye, durum
  zamanları), `PosCourierShift`, `PosExternalOrder` (platform, dış kimlik,
  ham yük).
- **Sağlayıcı:** `DeliveryPlatform` arayüzü (`pullOrders`, `accept`,
  `reject`, `updateStatus`), `DELIVERY_PLATFORM_DRIVER=fake`; `CallerId`
  arayüzü, `CALLER_ID_DRIVER=fake`.
- **Ekran:** `/satis/paket` (sipariş panosu), kurye ekranı (telefon web
  görünümü `/m/kurye`).
- **Kabul:** paket satış `orderType DELIVERY`, kanal adıyla raporlara
  düşer; kurye kapanışında kuryedeki nakit kasa kapanışına gelir; aynı
  platform siparişi iki kez alınmaz.
- **Testler:** e2e `pos-delivery`, `pos-platform-fake`; web pano.
- **Bağımlılık:** POS-5 (ödeme), POS-6 (mutfağa otomatik gönderim).
- **Kardo'dan iyi:** platform ve kendi paket siparişleri tek panoda, gecikme
  uyarısıyla; kurye başına teslim süresi raporu.

### POS-8: Kasa vardiyası ve gün sonu
- **Kapsam:** kasa açılışı (açılış nakdi), para giriş/çıkış (nedenli), kasiyer
  vardiyası devri, X raporu (anlık), gün sonu sihirbazı: açık adisyon ve
  bekleyen ödeme kontrolü, kör sayım, 47. aşama kapanış formunun POS
  verisiyle kendiliğinden dolması, Z kaydı (`PosDayClose`) ve fark.
- **Kardo:** KP-37, KP-38, KP-39.
- **Veri:** `PosDrawer` (şube kasası), `PosDrawerSession` (açan, kapanan,
  açılış, sayılan), `PosCashMovement`; `CashClosing.systemSnapshot` POS'tan.
- **API:** `/pos/drawers/:id/open|close|movements`, `/pos/reports/x`,
  `/pos/day-end` (kontrol listesi ve kapat).
- **Kabul:** kasa açılmadan nakit alınamaz; açık adisyon varken gün kapanmaz
  (ya da yetkiliyle ertesi güne devredilir, devir kayıtlı); kapanış formu
  POS toplamlarıyla birebir; kör sayımda kasiyer beklenen tutarı görmez.
- **Testler:** e2e `pos-drawer`, `pos-day-end` (47. aşama kapanışıyla
  bütünleşme, `FINANCE` modülü kapalıyken de çalışma).
- **Bağımlılık:** POS-5. `FINANCE` modülü isteğe bağlıdır.
- **Kardo'dan iyi:** gün sonu tek sihirbaz, eksik adım listesiyle; uzun açık
  adisyon gün sonu bildirimi (38. aşamada yapılmamıştı); kasa farkı şüpheli
  işlem kuralına bağlanabilir.

### POS-9: ÖKC (yazarkasa) ve satış e-belgesi
- **Kapsam:** mali cihaz arayüzü; adisyonun ÖKC'ye gönderilmesi, mali fiş
  numarasının alınması ve gönderilen adisyonun **kilitlenmesi** (değişiklik
  yalnız iptal/iade belgesiyle); ÖKC Z raporunun `PosDayClose`'a yazılması;
  satıştan e-Arşiv fatura ve e-Fatura (cari müşteriye) kesme; belge
  numarası fişte ve panelde.
- **Kardo:** KP-11 (ÖKC kilidi), KP-40, KP-41.
- **Veri:** `PosFiscalDevice` (şube, sürücü, seri), `PosFiscalDocument`
  (adisyon, tür FİŞ/E-ARŞİV/E-FATURA, numara, durum, hata).
- **Sağlayıcı:** `FiscalDevice` arayüzü (`openReceipt`, `addLine`,
  `pay`, `close`, `cancel`, `zReport`), `FISCAL_DRIVER=fake`; satış
  e-belgesi için `OutgoingEDocument` arayüzü 55. aşamanın entegratör
  ayarını ve `EINVOICE_DRIVER=fake` desenini kullanır.
- **Kabul:** mali fişi kesilmiş adisyonda kalem değiştirme komutu `423
  TICKET_FISCAL_LOCKED` döner; cihaz hatasında adisyon açık kalır ve
  yeniden deneme sunulur; sahte Z, POS toplamıyla mutabık.
- **Testler:** e2e `pos-fiscal-fake` (kilit, hata, yeniden deneme, Z),
  `pos-edocument-fake`.
- **Bağımlılık:** POS-5, POS-8.
- **Kardo'dan iyi:** ÖKC kilidi sunucuda ve her cihazda aynı (Kardo'da da
  sunucuda; bizde ayrıca kilit nedeni ve belge numarası adisyonda görünür);
  e-belge hatası panelde "Ne yapmalı?" kılavuzuna bağlı (52. aşama deseni).

### POS-10: Uzaktan onay, çevrimdışı çalışma, el terminali
- **Kapsam:** uzaktan onay (POS-4 onay isteği yöneticinin telefonuna push ve
  panel bildirimi; onay/ret; süre aşımı), garson el terminali görünümü
  (`/satis` dar ekran düzeni, PWA), çevrimdışı çalışma: katalog ve açık
  adisyonların yerel kopyası (IndexedDB), komut kuyruğu (`clientOpId` ile
  idempotent), bağlantı gelince sırayla gönderim ve çatışma ekranı;
  çevrimdışıyken nakit alınır; kart ödemesi terminalden alınıp "sonra eşle"
  olarak kuyruğa yazılır.
- **Kardo:** KP-42, KP-44, KP-45, KP-11 (çevrimdışı kilit kuralları).
- **Veri:** `PosApproval.method REMOTE`, `PosTerminal.lastSyncAt`;
  sunucuda değişiklik yok denecek kadar az (komut deseni POS-1'den hazır).
- **Ekran:** web `sw.js` yalnız `/satis` için veri önbelleği ekler (diğer
  sayfalar değişmez); mobil yönetici uygulamasına "Onay bekleyenler"
  (53. paket birleştikten sonra, onun ekran yapısına).
- **Kabul:** ağ kesikken 30 dakika satış yapılır, bağlantı gelince hiçbir
  kalem çift yazılmaz; uzaktan onay 2 dk içinde gelmezse istek düşer ve
  yerinde onaya döner; onay veren ve yöntem rapora girer.
- **Testler:** e2e `pos-approval-remote` (push sürücüsü bellekte),
  `pos-offline-replay` (aynı kuyruğun iki kez gönderimi); web kuyruk birim
  testleri (fake IndexedDB); mobil onay ekranı.
- **Bağımlılık:** POS-4, POS-5; mobil kısmı 53. paket.
- **Kardo'dan iyi:** Kardo POS bir WebView kabuğu; bizde çevrimdışı satış,
  çatışma ekranı ve onayın kim/nasıl verildiği kayıtlı.

## 5. İzlenebilirlik

| Envanter | Aşama | Envanter | Aşama |
| --- | --- | --- | --- |
| KP-01 masa planı | POS-3 | KP-24 indirim | POS-4 |
| KP-02 kuver | POS-3 | KP-25 servis bedeli, bahşiş | POS-4, POS-5 |
| KP-03 masa geçmişi | POS-3 | KP-26 ödeme tipleri | POS-1, POS-5 |
| KP-04 masasız satış | POS-1 | KP-27 parçalı ödeme | POS-5 |
| KP-05 masa taşıma/birleştirme | POS-4 | KP-28 kart ayrıntısı | POS-5 |
| KP-06 açık adisyon | POS-3 | KP-29 bekleyen/geçmeyen ödeme | POS-5 |
| KP-07 garson | POS-1, POS-3 | KP-30 ödeme yöntemi karşılığı (satır 86) | POS-1 |
| KP-08 cihaz | POS-1 | KP-31 sadakat ödülü | POS-5 |
| KP-09 iş günü | POS-1 | KP-32 kanal, satış türü | POS-7 |
| KP-10 kalem notu | POS-2 | KP-33 paket, kurye | POS-7 |
| KP-11 adisyon kilidi | POS-3, POS-9, POS-10 | KP-34 platform siparişi | POS-7 |
| KP-12 hesap bölme | POS-5 | KP-35 mutfağa gönderim | POS-6 |
| KP-13 kategori, ürün, KDV | POS-1 | KP-36 mutfak fişi, KDS, yazıcı | POS-6 |
| KP-14 opsiyonlar | POS-2 | KP-37 Z raporu | POS-8, POS-9 |
| KP-15 porsiyon | POS-2 | KP-38 kasa aç/kapa, gün sonu | POS-8 |
| KP-16 set menü | POS-2 | KP-39 açık adisyon kontrolü | POS-8 |
| KP-17 menü ürünü detayı (K1, K7) | POS-2 | KP-40 ÖKC | POS-9 |
| KP-18 dört opsiyon raporu | POS-2 | KP-41 e-Arşiv/e-Fatura | POS-9 |
| KP-19 fiyat değişikliği | POS-1 | KP-42 uzaktan onay | POS-10 |
| KP-20 ikram | POS-4 | KP-43 şüpheli işlem | POS-4 |
| KP-21 kalem silme, zayi | POS-4 | KP-44 çevrimdışı | POS-10 |
| KP-22 iptal | POS-4 | KP-45 web kabuğu, el terminali | POS-1, POS-10 |
| KP-23 iade | POS-5 | KP-46 şubeye göre fiyat | POS-1 |
| KP-47 grup ayrıntıları | POS-2 | KP-48 set menü slotu | POS-2 |
| KP-49 kopyala, arşiv, sırala | POS-2 | KP-50 menü KDV/stok, maliyet aralığı | POS-2 |
| KP-51 hazır notlar | POS-2 | KP-52 menü içinde, menü ek ücreti | POS-2 |
| KP-53 fişte seçenek/not, istasyona bileşen | POS-6 | KP-54 satış ekranı seçim ayarları | POS-4 |
| KP-55 not zorunluluğu | POS-4 | | |

Her aşama belgesi kendi satırlarını "var" yapar; canlı kayıtlar geldiğinde
(§0) bu tablo genişletilir.

## 6. 53–56 paketleriyle çakışma

Plan yazılırken uzak depoda 53, 54 ve 56 için dal ya da açık PR görünmedi;
55 ana dalda (#96). Paketlerin konusuna göre olası ortak dosyalar:

| Dosya | Kim dokunabilir | Nasıl kaçınılır |
| --- | --- | --- |
| `apps/api/prisma/schema.prisma` | 53, 54, 56 | POS modelleri dosyanın sonunda, `// ---- POS ----` başlıklı tek blokta; var olan modellere yalnız ters ilişki satırı eklenir (Branch, Account, Membership). |
| `apps/api/prisma/migrations/` | 53, 54, 56 | POS göç bandı `20270301…` (§3.8). |
| `apps/api/src/app.module.ts` | 54, 56 | Tek satır `...POS_CONTROLLERS`, `...POS_PROVIDERS` listenin sonuna. |
| `access/permissions.ts`, `access/role-templates.ts`, `modules/modules.ts`, `billing/pricing.ts`, `db/tenant-filter.ts` | 53, 54, 56 | Yalnız sona ekleme; var olan satır değiştirilmez. |
| `web/src/routes.tsx`, `pages/panel/PanelLayout.tsx`, `lib/shellIndex.ts`, `lib/permissions.ts`, `lib/modules.ts`, `api/types.ts` | 54 (ayarlar, komut paleti), 56 (asistan) | Satış ekranı rotaları `routes.tsx` içinde tek `posRoutes` dizisi (`pages/pos/routes.tsx`'ten); menü girdisi tek satır. |
| `apps/mobile/**` | 53 | POS-1…9 mobile dokunmaz; POS-10'un mobil kısmı 53 birleştikten sonra. |
| `notifications/*`, push | 53, 56 | POS-10 var olan bildirim API'sini çağırır, değiştirmez. |
| `demo/demo-seed.ts`, `README.md`, `docs/ucretli-moduller.md` | hepsi | Sona ekleme; demo POS verisi ayrı dosya `demo/demo-pos.ts`. |
| `finance/e-belge/*` | 56 (yapay zekâ okuyucu) | POS-9 giden belge için yeni dosya (`pos/edocument/`), 55/56 dosyalarını değiştirmez. |

Kural: her POS dalı açılmadan önce ana dal çekilir, PR birleşmeden hemen
önce ana dala yeniden yerleştirilir; 53–56 dallarına ve PR'larına dokunulmaz.

## 7. Sahte sağlayıcıyla ilerlenecekler ve gerçek entegrasyona kalanlar

| Konu | Planda (sahte) | Gerçek entegrasyon için gereken |
| --- | --- | --- |
| ÖKC / yazarkasa (POS-9) | `FISCAL_DRIVER=fake`: mali fiş no, Z, hata, kilit | Seçilen ÖKC markası (Ingenico, Beko, Hugin, Profilo vb.) ve GMP-3 / üretici SDK'sı; cihaz ve test sertifikası; büyük olasılıkla Android ÖKC'de çalışan yerel uygulama ya da kasa ajanı köprüsü. |
| Kart terminali (POS-5) | `CARD_TERMINAL_DRIVER=fake` | Banka POS'u ya da ÖKC-POS ile entegrasyon (çoğunlukla ÖKC üzerinden); banka anlaşması. |
| Satış e-Arşiv / e-Fatura (POS-9) | Giden belge arayüzü, `fake` | Entegratör sözleşmesi ve API anahtarı (`docs/e-arsiv-entegrator.md`), GİB test ortamı. |
| Yazıcı (POS-6) | `PRINT_DRIVER=fake`, panelde metin ön izleme | Kasa ajanına ESC/POS çıktısı (ağ yazıcısı 9100 portu, USB); gerçek yazıcıyla deneme. |
| Platform siparişleri (POS-7) | `DELIVERY_PLATFORM_DRIVER=fake` | Yemeksepeti, Getir, Trendyol Yemek entegrasyon başvurusu ve anahtarları. |
| Arayan numara (POS-7) | `CALLER_ID_DRIVER=fake` | Santral/USB caller ID cihazı ya da bulut santral webhook'u. |
| Uzaktan onay push (POS-10) | Var olan push sürücüsü (bellek/log) | Var olan Expo push (canlı ayar zaten 6. aşamada); ek iş yok. |

Hiçbir aşama para harcamayı, canlıya yüklemeyi ya da dış hesap açmayı
gerektirmez; gerçek sürücüler ayrı, sonraki PR'larla ve sahibin onayıyla
eklenir.

## 8. Sıra ve dalga

1. POS-1 → POS-2 ve POS-3 (paralel olabilir; ikisi de yalnız POS-1'e bağlı)
2. POS-4 (POS-3'ten sonra), POS-5 (POS-1'den sonra; kaleme göre bölme
   POS-3'ü ister)
3. POS-6 → POS-7
4. POS-8 → POS-9
5. POS-10 (53. paket birleştikten sonra mobil kısmıyla)
