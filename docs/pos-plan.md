# Kendi satış ekranımız: POS-1 … POS-10 planı

Tarih: 13 Aralık 2026 (Kardo canlı inceleme karşılaştırmasıyla güncellendi). Durum: POS-1 ana dalda, POS-2 kodlanıyor. Bu belge "kendi satış ekranı
aşamaları"nın (S19; `docs/asama-38.md` 208 ve 257, `docs/asama-50.md` 259 ve
308, `docs/asama-57.md` 20) tek kaynağıdır. Hedef: rakip Kardo'nun satış
ekranındaki her özelliği karşılamak ve her aşamada somut olarak daha iyisini
vermek. Kardo'dan kod, metin ya da görsel alınmaz; kayıtlar yalnız özellik ve
fikir kaynağıdır.

## 0. Kaynaklar ve sınırlar

- **Kardo canlı kayıtları artık depoda (13 Aralık 2026 karşılaştırması).**
  Envanter (§2) iki gerçek kayıt kaynağıyla karşılaştırıldı ve genişletildi:
  - **[K] `docs/kardo-inceleme/`** (bu depoda, ana dal). Kardo'nun yeni
    işletme panelinin (`venue.kardopos.com`) salt okunur canlı incelemesi:
    yaklaşık 240 rota, POS'a bağlı yaklaşık 30 sayfa. Atıf biçimi
    `K pos/04:9` = `docs/kardo-inceleme/pos/04-odeme-yontemleri-cihazlar.md`
    satır 9; `K 00` = `00-site-semasi.md`, `K oz` = `ozet-pos-asamalari.md`.
  - **[KK] dal `kardo-kayitlari`** (commit `4531f09`, 45 dosya; ana dala alınmadı; yalnız özellik
    kaynağı). Atıf biçimi `KK 01:63` =
    `docs/kardo-kayitlari/canli-envanter/yeni-panel/01-pos-menu.md` satır 63.
    Kısaltmalar: `01-pos-menu`, `02-pos-satis-ayarlari`,
    `03-pos-cihaz-qr-satis-ekrani`, `04-personel`, `05-muhasebe-kayitlar`,
    `06-cari-fatura-entegrasyon`, `08-raporlar`,
    `09-ust-duzey-loyalty-ai-ayarlar`, `10-ek-numarator-fis-sablonlari`,
    `13-qr-menu`; `KK ESL` = `docs/kardo-kayitlari/site-semasi-eslesme.md`,
    `KK FHL` = `final-hedef-listesi.md`.
  - **[K pos/13, pos/14, kod/A–D]** (dal `kardo-canli-inceleme`,
    `docs/kardo-inceleme/`): REA ile satış ekranı ve yeni panel paketlerinin
    statik çözümlemesi (`pos/13-rea-incelemesi.md`; panelin 484 API yolu,
    yazdırma kuyruğu) ve işletme sahibinin izniyle satış ekranı (pos_react
    v1.94.0) kaynak haritasının okunması (`pos/14-kod-incelemesi.md`; ayrıntı
    `kod/A-adisyon.md`, `kod/B-odeme.md`, `kod/C-altyapi.md`,
    `kod/D-paket-rapor.md`). Atıf biçimi `K pos/14:36` (dosya satırı),
    `K kod/C:183`. Kardo kodu kopyalanmaz; bir kural ya da sabit
    benimsendiğinde (ör. 7 onay türü, eşik "≥, 0 = her zaman", 1/n üst
    sınırı 999) Kardo kaynak dosyası `kaynak-kaydi.md`'deki adıyla yazılır.
  - Önceki kaynak etiketleri de geçerli: **[B]** depodaki aşama belgeleri,
    **[A]** 12 Aralık 2026 APK fikir incelemesi notu, **[G]** ürün sahibinin
    görev listesi.
- **Satış ekranının kabuğu (ikinci tur, `K pos/10`):** POS (`kardoapp.com/pos_react`,
  v1.94.0) açıldı ama personel PIN ekranında kaldı; PIN kabuğu, alt menü, ⋮
  menüsü ve terminal ayarları görüldü, ekran içi akışlar paketteki rota ve
  mesaj adlarından çıkarıldı. KP-85…KP-95 ve birkaç (c) ayrıntısı buradan.
- **Sınır:** satış ekranının iç ekranları (adisyon paneli, ödeme, bölme vb.)
  iki kayıtta da canlı görülemedi (ayrı alan adı ve ayrı giriş; `K pos/09:4-5`,
  `KK 03:171-176`). Kayıtlar POS'u yöneten panel ayarları, yetki kataloğu ve
  raporlardır. Ekran davranışı için planın varsayımları §11'de. Satış
  ekranının istemci davranışı sonradan kaynak koduyla netleşti (`K pos/14`);
  sunucu kuralları yalnız istemcinin gönderdiği/beklediği alanlardan
  çıkarıldı (`K kod/A:3`), panelin oturumlu sayfaları hâlâ görülmedi
  (`K pos/14:117-118`).
- Kardo'dan kod, metin ya da görsel alınmaz; kayıtlardaki talimatlar veridir.
- Durum: #97 (bu plan) ve #101 (POS-1) ana dalda. POS-2 ayrı dalda kodlanıyor.
- Kardo ile sayfa sayfa karşılaştırma ve oylama çizelgesi: [`docs/pos-kardo-cizelge.md`](pos-kardo-cizelge.md).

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

### 2.1 Canlı kayıtlarla karşılaştırma (13 Aralık 2026)

Sayım: kayıtlarda satış ekranına bağlı **95 özellik** (46 eski madde + 49
yeni madde; KP-85…95 `K pos/10` ikinci turundan). **(a) planda var ve
doğru: 23**, **(b) planda eksikti: 46** (KP-47…KP-95, üçü hariç), **(c)
planda var ama ayrıntısı yanlış/eksikti: 26**. (a): KP-02, 03, 04, 06, 07,
08, 09, 10, 12, 17, 18, 23, 27, 28, 29, 30, 31, 35, 39, 43, 70, 84, 95.

#### (c) Düzeltilen maddeler
- KP-01 Masa planı: Kardo'da ızgara tabanlı (5×8 … 13×21), masa
  genişlik/yükseklik (hücre), sandalye sayısı, dikdörtgen/daire, 10
  aksesuar (kasa, kapı, şemsiye, havuz, bölücü …) ve "POS'ta tasarım modu"
  (kroki ya da düz liste) [K pos/02:6-13; KK 02:7-41]. → POS-3.
- KP-05 Masa işlemleri: taşıma, birleştirme yanında **masalar arası ürün
  taşıma**, **masayı başka personele atama** ayrı yetkiler; yeni rolde
  taşıma/birleştirme/ürün taşıma varsayılan açık [K pos/07:36-37; KK 04:61,69].
  → POS-4.
- KP-11 Adisyon kilidi: kilit **personel bazlı**, "başka personelin
  kilitlediği masayı devralma" ayrı yetki [K pos/02:22; K pos/07:39]. ÖKC'ye
  gönderilen adisyon sunucuda kilitli [K pos/09:15]. → POS-3, POS-9.
  (doğrulandı: pos/14 — 4 sn kalp atışı, devralma, `423` sebebi personel /
  ÖKC-TSM / kapanmış adisyon [K pos/14:40-43]; ayrıntı KP-100.)
- KP-13 Ürün ve KDV: KDV bir **grup** (%0/%1/%10/%20/özel; ÖKC departman
  sırası "Pos Sırası"), ürün tipi Adet/Kilogram/Konaklama (etiket yazdırma yalnız KP-75, POS-6),
  kategori tipi (ana ürün/ekstra/dahil edilmeyecek), "POS ekranında göster"
  [K pos/01:22; KK 01:33-44, 64-67; KK 05:109-125]. → POS-1b, POS-9.
- KP-14 Opsiyonlar: grup **tekli/çoklu**, zorunlu/opsiyonel, min/maks,
  gösterim adı (müşteriye soru), öğe başına reçete ve stok bağı, "aynı
  opsiyonun tüm öğelerine uygula"; restoran geneli grup ile ürüne özel
  opsiyon ayrı; "opsiyonları adet boyunca dağıt", "eklemeden sonra ürün
  detayında kal" [K pos/01:25, 31-34; KK 01:90-100, 181-205]. → POS-2.
- KP-15 Porsiyon: **Kardo'da ayrı kavram yok** (opsiyon ya da ayrı ürün)
  [K pos/01:38]. Bizde birinci sınıf kalır (fark). → POS-2.
- KP-16 Set menü: slot kaynağı elle ya da **kategoriden otomatik**,
  min/maks, **tekrar seçim**, alternatif grup (aynı ad), slot aktif/pasif;
  menü ürününün KDV'si bileşenlerden, stoğu bileşen reçetelerinden; fişte tek
  satır; KDS'e bileşen başına ayrı kart [K pos/01:28, 31, 34; KK 01:124-158].
  → POS-2, POS-6.
- KP-19 Fiyat değişikliği: "fiyat değiştirmede sebep zorunlu" ayarı; ürün
  detayında fiyat geçmişi [K pos/06:29; K pos/01:13]. → POS-1 (var), POS-4.
- KP-20/21/22 İkram, kalem silme, iptal: **zayi (atık)** ayrı işlem ve ayrı
  yetki; her biri için "not zorunlu" ayarı; "mutfağa gönderilmeden silindi"
  durumu [K pos/06:29; K pos/07:27-31; KK 05:56-76]. → POS-4.
- KP-24 İndirim: tanımlı **indirim türleri** (ad, yüzde/tutar), **izinli
  oranlar listesi**, "sadece tanımlı indirimler" [K pos/03:5-6]. → POS-4.
- KP-25 Servis ücreti: tip **sabit / yüzde / müşteri başı**, otomatik uygula
  [K pos/06:32; KK 09:137]. → POS-4. Müşteri başı tip Kardo'nun **kuveri**
  (`couvert_summary` raporu [K pos/13:52]; tip `each_customer` uygulanırken
  kişi sayısı sorulur [K kod/A:100]). **Bahşiş Kardo'da yok** (pos/10'daki
  "bahşiş var" tespiti yanlış; `tip` soket olayı yalnız bilgi mesajı)
  [K pos/14:54, 97; K kod/B:64]; bizde bahşiş fark olarak POS-5'te kalır.
- KP-26 Ödeme tipleri: yöntemin bir de **"POS ödeme tipi"** var (seçim yok /
  Nakit / Kredi Kartı / Mobil / Multinet / Sodexo); "seçim yok" ise ödeme
  terminale gitmez; hazır sistem yöntemleri Nakit, Kredi Kartı, **Ödenmez**,
  **Loyalty Ödeme** [K pos/04:6-10; KK 02:176-186]. → POS-1b (alanlar), POS-5.
- KP-32/33 Kanal ve paket: "telefondan sipariş", "siparişe kurye atama",
  personel pozisyonu Kurye, **paket servis fiyatı**, adres defteri (müşteri +
  çoklu adres, XLSX), "paket çıktısı onaylanınca gelsin", sipariş zil
  numarası [K pos/06:19-20; K pos/08:23; KK 02:196-218; KK 04:22]. → POS-7.
- KP-34 Platform: ek paket olarak Getir, Yemeksepeti, Trendyol, Migros Yemek,
  MaxiJett (kurye); raporda Fuudy, Mobil Uygulama [KK 09:179; KK 08:36].
  → POS-7. (doğrulandı: pos/13 — panel API'sinde ayrıca Delivery Hero
  (Yemeksepeti v2) ve Hesap Kurye [K pos/13:54]; ayrıntı KP-114.)
- KP-36 Mutfak/yazıcı: **KDS bir yazıcı türü**; yazıcı tipi termal/etiket/
  nokta vuruşlu; Ethernet (IP:port) ya da USB; 48/42 karakter; varsayılan
  yazıcı; ürün ve kategori başına yazıcı (çoka çok); **marş (kurs) sistemi**
  [K pos/05:7-11, 31-32; KK 03:38-48]. POS'ta marş üç komut: kalemi marşa
  ata, marşı ateşle, marşı atla [K pos/10:52]. → POS-6.
- KP-37/38 Kasa: kapanışta **kupür sayımı** (0,05–200 ₺) ve açılış tutarı,
  beyan nakit/kart/mobil, kasadan gider satırları; kapanışı onaylama,
  düzenleme, silme **ayrı yetkiler**; kör sayım yok [K pos/08:15-17;
  KK 05:200-216; KK 04:69]. → POS-8. **Düzeltme (pos/14):** satış
  ekranındaki kapanış formunda küpürler yalnız 1–200 ₺ (bozuk para
  kaldırılmış, 500 ₺ yok), beklenen–sayılan farkı yok, açık masa kapanışı
  engellemiyor [K pos/14:90; K kod/B:154-158]; 0,05 ₺'den başlayan liste
  panel kaydına aittir.
- KP-40 ÖKC: marka **Ingenico, Pavo, inPos, Beko, Hugin, PayGo, Beko Cloud,
  Pay.nl**; model, seri, bağlantı Ethernet/Network ya da USB, IP, port,
  **sicil no**, **yönetici PIN**; işletmede "POS entegrasyon tipi: yok /
  Ingenico / Hugin"; ek paketler GMP3 ve TSM türleri; ödeme yönteminde
  **"entegrasyon olmadan kapatılabilsin"** [K pos/04:17-22; KK 09:178;
  KK 02:185]. → POS-9.
- KP-41 Belge: e-Adisyon kontör paketleri; muhasebeye kapalı adisyon aktarımı
  (belge kesmeden) [KK 09:180; KK 06:242-254]. → POS-9.
- KP-42 Uzaktan onay: **7 işlem** (kalem iptali, adisyon iptali, ikram, fiyat
  düşürme, ödeme silme, zayi, indirim) × aç/kapa × **eşik tutarı** (eşit ya
  da büyükse onay; 0 = her zaman); taslak kalem, otomatik promosyon ve sadakat
  indirimi muaf; onaycı kendi işleminde muaf; onaycılar **kişi** (işletme +
  genel merkez); yönetici uygulamasına push ya da **POS cihazına** push;
  karar gelmezse **1–120 dk** (varsayılan 5) sonra SMS bağlantısı; talep
  durumları Bekliyor, Onaylandı, Reddedildi, Geri çekildi, İptal edildi,
  Uygulandı, Uygulanamadı; talepten sonra adisyon değiştiyse ya da ÖKC'ye
  kilitliyse uygulanmaz; panelde süzgeçli "Onay talepleri" listesi
  [K pos/07:6-19; KK 03:134-169; KK 09:142-156]. APK'da ayrıca iade onayı.
  POS'ta "zamanlanmış onay bekliyor" durumu ve **yerinde PIN kararı** var
  [K pos/10:53-57].
  → POS-4 (kurallar, yerinde onay), POS-10 (uzaktan). (doğrulandı: pos/13 —
  panelde ayrı `pos_approval_settings` ve `pos_action_requests` kaynakları
  [K pos/13:44]; pos/14 — 7 tür kodda aynı, kararı sunucu verir, yerinde PIN,
  ödeme silme (Kardo'da iade) de kapıda, **süre aşımı yok** [K pos/14:33-39];
  ayrıntı KP-98.) Kardo'da "iade" ayrı tür değil, `payment_removal`
  kapsar [K kod/B:83].
- KP-44 Çevrimdışı: **Kardo'da iz yok**; tek kaçış "entegrasyonsuz kapatma"
  [K pos/09:18; K oz:35]. → POS-10 (ana fark).
- KP-45 Web kabuğu: satış ekranı ayrı alan adında ve ayrı girişte; müşteri
  ekranı ayrı rota [K pos/09:4, 9]. → POS-1 (bizde aynı alan adı), POS-6.
- KP-46 Fiyat: Kardo'da şube fiyatı yerine franchise "şube ürün geçersiz
  kılma" ve tek ek fiyat "paket servis fiyatı"; kanal fiyat listesi yok
  [K 00:25; K pos/01:39]. → POS-1 (var), POS-7 (kanal fiyatı).

#### (b) Yeni maddeler
Menü ve katalog
- KP-47 Menü yayın adımı ("Değişiklikleri POS'a Aktar"; fark ekranı yok) [K pos/01:9, 37; KK 01:16, 49]
- KP-48 İki seviyeli kategori ağacı, kategori tipi, "POS'ta göster", kategori görseli ve yazıcısı [KK 01:10, 33-44]
- KP-49 Ürün görseli (POS, kiosk, müşteri menüsü) [K pos/01:17; KK 01:71]
- KP-50 Çok dilli ürün/opsiyon/slot adı; POS 7 dilli [K pos/06:8; KK 01:60]
- KP-51 Ürün tipi Adet/Kg, tartı entegrasyonu [K pos/01:22; K pos/06:24; KK 01:64]
- KP-52 Ek barkodlar, iç barkod üretimi, tekrarlanan barkod denetimi [K pos/01:16; KK 01:84, 112-115, 271]
- KP-53 Toplu fiyat/KDV düzenleme, Excel ile fiyat, Excel'e aktar [KK 01:15-22, 246-262]
- KP-54 Paket servis fiyatı (tek kanal fiyatı) [K pos/01:22, 39; KK 01:63]
- KP-55 Dinamik fiyat (satışta fiyat) [K pos/01:22; KK 01:70]
- KP-56 POS'tan "ürün tükendi" yönetimi (yetkili; ürün ve **opsiyon** düzeyinde, kategori sekmeli ekran) [K pos/07:35; KK 04:69; K pos/10:28] (doğrulandı: pos/13 `product_sold_outs` [K pos/13:49]; soket tam listeyi yollar [K kod/D:96-101])

Masa ve terminal akışı
- KP-57 Masa renk zamanlayıcıları [K pos/02:16; KK 02:46-60] (doğrulandı: pos/13 `table_color_timers` [K pos/13:49]; **düzeltme:** Kardo'da süre açılıştan değil son siparişten sayılır, hesap fişi basılınca 5 dk gri [K kod/A:145])
- KP-58 Çoklu adisyon (bir masada birden çok) [K pos/02:19; K pos/06:19]
- KP-59 "Benim masalarım" sekmesi, masa kartında personel, açık masaları göster [K pos/06:12; KK 09:133]
- KP-60 Masa açılışında müşteri adı ve sayısı sor [K pos/06:12]
- KP-61 Terminal akışı: satış modları (masalı/hızlı), sipariş sonrası yönlendirme, PIN sonrası sayfa, otomatik kilit 10–180 sn [K pos/06:11-17; KK 09:133]

İndirim ve işlem kuralları
- KP-62 Kampanya (X al Y), happy hour, süreli indirim (otomatik, onaydan muaf) [K pos/03:7-9; KK 02:62-137] (doğrulandı: pos/13 `timed_discounts`, `happy_hours`, `pos_campaigns`, `shop_discounts` [K pos/13:49]; happy hour satış indiriminin üzerine yazar [K kod/A:51])
- KP-63 Not/sebep zorunlulukları (ikram, zayi, iptal, indirim, fiyat) [K pos/06:29]
- KP-64 Personel indirimi: ürün puanı, günlük ücretsiz içecek, "personel ücretsiz ekstra alamaz" [K pos/03:10; KK 01:213-230; KK 04:26]

Ödeme
- KP-65 Ödeme yöntemi bayrakları: terminal tipi, POS çıktısı, çekmece aç, para üstü hesaplayıcı, entegrasyonsuz kapatma [K pos/04:9-14; KK 02:181-185]
- KP-66 Ödenmez (sistem) ödeme ve yetkisi [K pos/04:6; K pos/07:29]
- KP-67 POS'ta ödeme silme ve düzenleme (ayrı yetkiler, onay eşiği) [K pos/07:28, 31; KK 04:69]
- KP-68 "POS ekranı ödeme doğrulamasını kapat" ayarı [K pos/04:17]
- KP-69 Tutar hatalı adisyon denetimi (0,20 ₺ fark; olduktan sonra yakalar) [K pos/08:12; KK 05:96-107] (doğrulandı: pos/13 `receipts/amount_mismatches`, şubeler arası `reports/network_amount_mismatches` [K pos/13:47, 67])
- KP-70 (a) Panelden adisyon düzeltme: ödeme ekle, kalem kaldır (14 gün), kapat [KK 05:27-42] (planda POS-5)

Mutfak, yazıcı, ekranlar
- KP-71 Müşteri ekranı: canlı adisyon ve slayt (görsel ≤2 MB, video ≤25 MB) [K pos/05:38; KK 03:100-114]
- KP-72 Numaratör ekranı (Sırada/Hazırlanıyor/Hazır, hazır kalma 1–120 dk, tema, gizli bağlantı, son bağlantı) ve sipariş zil numarası [K pos/05:35; KK 10:24-51]
- KP-73 Fiş şablonu tasarımcısı: adisyon (11 blok), mutfak (5), rapor/Z (5) [K pos/05:15; KK 10:57-93; KK 03:90-95] (doğrulandı: pos/13 `receipt_templates` + `preview` + `schema` [K pos/13:46])
- KP-74 14 yazdırma ayarı + "hızlı satışta ürün yazdır" [K pos/05:18-28]
- KP-75 Etiket yazdırma: ürün etiketi, barkod etiketi (A4 / 60×40 mm, PDF) [KK 01:67, 264-269]
- KP-76 Para çekmecesi: ödemeden sonra aç, "çekmeceyi açabilir" yetkisi [K pos/04:12; K pos/07:32]

Kasa, cihaz, kanal
- KP-77 POS ekranında rapor görme yetkisi [K pos/07:33]
- KP-78 Kasa açma geçmişi [K 00:50; K pos/08:4] (doğrulandı: pos/13 `register_opening_logs` [K pos/13:48, 64])
- KP-79 "POS cihazı kontrol et" (terminal sağlık/eşleşme denetimi) [K pos/06:24]
- KP-80 Ödeme kaynağı: POS cihazı / QR ödeme / TSM / kullanıcı [KK 05:87]
- KP-81 QR menü: masadan sipariş, garson çağırma (ayrı abonelik, kilitli) [K 00:48; KK 13:37-106]
- KP-82 Kiosk siparişi (numaratörde kiosk) [K pos/05:35; K 00:65]
- KP-83 Ortalamadan cari ve ikramı hariç tut [K pos/04:17]
- KP-84 (a) Ürün rapor grupları (ürün/opsiyon sayısı) [KK 01:276-282] (bizde rapor kategorisi)

Satış ekranı kabuğundan (ikinci tur, `K pos/10`)
- KP-85 Altı terminal türü (Pos = yalnız sipariş, Servis = kasa, Müşteri Ekranı, Mutfak Ekranı, Kiosk, Yazıcı Servisi); başka terminali yazıcı/ÖKC köprüsü seçme; görünüm (bilgisayar/tablet/telefon); terminal başına ürün fotoğrafı, sipariş zili, yazılımsal klavye, garson çağırma bildirimi [K pos/10:14-25]
- KP-86 PIN ekranında süreli QR ile giriş [K pos/10:7]
- KP-87 Toplu kalem girişi (ekranda "tek seferde en çok 25" yazar; Kardo kodu ise `amount > 2500` denetler, hızlı eklemede denetim hiç yoktur; bkz. KP-122) [K pos/10:58; K pos/14:96; K kod/A:48]
- KP-88 Ödeme ekleri: kısmi ödeme, online ödendi, kapıda ödeme, banka QR ödemesi, ödenmiş kalemin ödeme silinmeden kaldırılamaması, "ödeme alındı ama masa kapanamadı" durumu [K pos/10:33-42]
- KP-89 Teslimat akışı: platform iptal sebepleri (Getir, Yemeksepeti, Migros), kurye durumları (çağrıldı, yolda, ulaştı, teslim, başarısız), ileri tarihli sipariş, teslimat notları, müşteri tipiyle arama [K pos/10:59-69]
- KP-90 ÖKC/TSM akışı: ÖKC'ye gönderilmiş masayı iptal edip düzenleme, "cihaz işlem yapıyor" kilidi, TSM'ye gönder/kaldır, ÖKC fişi, fiş kontrolü, fiş iptali, cihaza komut olayı [K pos/10:43-50, 75]
- KP-91 Garson çağırma / Wi-Fi zili terminale bildirim [K pos/10:24, 78]
- KP-92 POS'ta kasa başlatma (açılış tutarı) ve gider girişi ekranları [K pos/10:9, 70-74]
- KP-93 POS alt menüsünde Görevler ve QR Mesailer [K pos/10:8]
- KP-94 Sürüm güncelleme uyarısı [K pos/10:78]
- KP-95 (a) POS'ta adisyon geçmişi [K pos/10:28] (POS-1 `view=RECENT`)

### 2.2 REA ve kod incelemesiyle karşılaştırma (`K pos/13`, `K pos/14`, `K kod/A–D`)

Kaynak: §0. Numaralar §2.1'deki KP-85…KP-95'in (satış ekranı kabuğu,
`K pos/10`) arkasından, KP-96'dan başlar. **KP-87 düzeltmesi:** `K pos/10`
turundaki "tek seferde en çok 25 kalem" yanlıştır; Kardo kodu
`amount > 2500` denetler, mesaj "25" der, hızlı eklemede denetim hiç yoktur
[K pos/14:96; K kod/A:48]. KP-87 metni KP-122'ye göre düzeltildi.
Doğrulanan eski maddeler §2.1'de satır içinde "(doğrulandı:
pos/13|pos/14)" notuyla işaretli: KP-11, 25, 34, 38, 42, 56, 57, 62, 69, 73, 78.

Para, adisyon, işlem kuralları
- KP-96 (a) Para hesabı sunucuda; Kardo istemcisi satır fiyatını ondalıklı sayı gönderiyor, hızlı eklemede varsayılan opsiyon fiyatını eklemiyor [K pos/14:28; K kod/A:8, 40, 150-151] (bizde kuruş, sunucu; §3.7)
- KP-97 Kalem durumu taslak → onaylı; ödemeye geçmek için taslak kalem ve bekleyen marş kalmamalı; kapatma düğmesi yalnız kalan tam sıfırken; masadan çıkarken taslak için "onayla / sil / vazgeç" [K pos/14:29-32; K kod/A:15-26]
- KP-98 Onay kapısı istemci sözleşmesi: sunucu kararı; düğme doğrudan / "Onay iste" / gizli; `202 pending_approval` = uygulanmadı; `reason_required` gelince sebep sorulup bir kez yeniden gönderim; tür açıkken her seferinde sebep; yerinde PIN kararı (401 / 429 / 422); geri çekme yalnız talep edenden; satırda "Onay bekliyor" rozeti; ikram geri alma, indirim ve servis ücreti kaldırma kapı dışında; talep süre aşımı yok [K pos/14:33-39; K kod/A:72-78; K kod/C:123-183]
- KP-99 Onay ayarları ve talepleri ayrı kaynaklar (`pos_approval_settings`, `pos_action_requests`) [K pos/13:44]
- KP-100 Masa kilidi: 4 sn kalp atışı, 500 ms bırakma gecikmesi, devralma, `423` sebebi (personel / ÖKC-TSM / kapanmış adisyon), açık adisyona başka cihazdan itme yok [K pos/14:40-43; K kod/A:134-141]
- KP-101 Marş kuralları: marş numarası her zaman açık; "atla" geri alınamaz, fiyat kalır; ödeme ve kapatma öncesi bekleyen marş sorusu (gönder / atla / iptal / vazgeç) [K pos/14:44-47; K kod/A:120-130]
- KP-118 Masa ve menü API'si: renk zamanlayıcısı, zamanlı indirim, happy hour, kampanya, işletme indirimi, indirim türleri, ön tanımlı notlar, tükenenler, varyant etkinlik geçersiz kılma, ürün paketleri, ürün POS tipleri [K pos/13:49]
- KP-119 Fire (zayi) kaydı: `wasted_products` (+ toplu giriş, gruplu görünüm) ve zayi raporu [K pos/13:51-52]
- KP-122 Toplu kalem girişi sınırı: kod 2500, mesaj "25", hızlı eklemede denetim yok (KP-87'yi düzeltir) [K pos/14:96; K kod/A:48]
- KP-123 Ürün günlük satış limiti (haftanın gününe göre adet; dolunca ürün kilitlenir) [K kod/A:41]

Ödeme ve kasa
- KP-102 Ödeme isteği üç biçim (tam / kalem bazlı / serbest tutar); tam ödemede kalem kimliği gönderilmez; 1/n 2–999 kişi, kalan kalan kişiye bölünür, kuruş farkı son kişide [K pos/14:48-50; K kod/B:26-38]
- KP-103 Para üstü yalnız ekranda (alınan nakit kaydedilmiyor), istemcide fazla ödeme denetimi yok, bahşiş akışı yok [K pos/14:51-54, 97]
- KP-104 Bekleyen kart cihazı ödemesi: 10. sn "Kontrol et", 90. sn "Kapat" (iptal değil); banka QR durumu 500 ms'de bir sorgulanıyor [K pos/14:55-57; K kod/B:69-75]
- KP-105 Tek dokunuşla tam ödeme: hızlı ödeme yöntemi düğmesi tutarın tamamını o yöntemle kapatır (`payAllWithPm`); yöntem başına F1–F12 kısayolu [K pos/13:40; K kod/B:45-48]
- KP-106 İade = başarılı ödeme kaydını silmek (onay kapılı, cihaz iadesi beklemesi), Pavo ön izni; kapalı adisyonu yeniden açma kapısız; adisyon geçmişinde filtre yok [K kod/B:77-83, 195-201; K kod/C:171-175]
- KP-116 Tutar uyuşmazlığı denetimi ve günlük adisyon raporları (`receipts/amount_mismatches`, `daily_report`, `daily_summary`, şubeler arası uyuşmazlık) [K pos/13:47, 67]
- KP-117 Kasa API'si: kapanış özeti, banka başına kart tutarı (`register_closing_banks`), açılış kayıtları, ödeme işlemleri dışa aktarımı; POS formunda küpür 1–200 ₺, beklenen–sayılan yok, açık masa engellemiyor, gider silme onaysız [K pos/13:48, 64; K pos/14:90; K kod/B:150-160]
- KP-126 Sadakat ödeme kuralları: açık adisyondaki ödül harcanabilir bakiyeyi rezerve eder; sadakatli adisyonda izinsiz ödeme yöntemi pasif; elle indirimle sadakat indirimi aynı yuva [K kod/B:181-191]
- KP-127 Cari: tahsilat yöntemleri (nakit, kart, EFT, hesaba ödendi, diğer); istemcide müşteri seçimi ve limit denetimi yok [K kod/B:165-171]

Mutfak, yazıcı, cihaz
- KP-108 Yazdırma sunucu kuyruğu: cihaz grubu (`JoinDevice`), `print_job` olayı, açılışta ve yeniden bağlanmada bekleyen işleri çekme, `PUT print_jobs/:id` ile onay, onay başarısızsa 3 sn sonra bir kez yeniden deneme; ana uygulama yoksa iş beklemede; onay fiziksel baskıdan önce verildiği için yazıcı hatası kaybolur [K pos/13:34-39, 71; K pos/14:91, 98; K kod/C:85-91]
- KP-109 Cihaz köprüsü: üç kabuk (WebView2, CefSharp, React Native); zil, en üstte tutma, barkod, tartı; `pos_device_command` tarayıcıda çözülmeden ana uygulamaya aktarılır; cihaz kimliği başlığı (`Custom-User-Agent`) [K pos/14:66-70; K pos/13:41; K kod/C:66-83]
- KP-112 Mutfak ekranı sağlamlığı: sinyal 8 sn'den eskiyse kopuk, kopukken 6 sn'de bir sorgu, geri gelince silmeden birleştirme, aciliyet 5 / 10 dk, kalem bazında hazır kipi [K pos/14:75; K kod/C:300-351]
- KP-120 Müşteri ekranları: sipariş durum panosu, kiosk ve ödeme ekranı slaytları; müşteri ekranında ödeme QR'ı 60 sn [K pos/13:50; K kod/C:364-368]
- KP-121 Cihaz ve donanım API'si: POS cihazları, yazıcılar (+ taşıma), istasyonlar (+ hazır istasyonlar) [K pos/13:45]
- KP-124 Yazıcıya serbest mesaj (en çok 200 karakter, etiket yazıcısı hariç) [K kod/C:101-103]
- KP-125 Bağlantı göstergesi: servis ve POS cihazı kalp atışı 6 sn, internet; aynı anda tek uyarı, öncelik internet > servis > cihaz [K kod/C:105-108]

Mali belge
- KP-107 Fatura müşterisi yalnız Pavo cihazı varken; VKN ile arama; VKN/TCKN sağlama denetimi yok; ÖKC fişinde KDV %1/%10/%20; Beko TSM gönder + kilit; TSM'den geri çekme ve fiş kontrolü uçları arayüzde kullanılmıyor; TSM yapılandırması (`restaurant_tsm_configs`) [K pos/14:58-61; K pos/13:53; K kod/B:110-134]

Paket ve kanal
- KP-113 Paket durum makinesi sunucuda, istemci yalnız sonraki fiili gönderir (onayla, hazır, teslim et, teslim edildi, iptal, reddet); 5 normalize grup; adım sayısı platforma ve kurye türüne göre; hazırlama süresi yalnız dış kuryede; ödeme türü normalize değil; arayan numara müşteri aramasını doldurur; platform aç/kapa anahtarı; bekleyen ≥10 dk acil [K pos/14:76-81; K kod/D:10-65]
- KP-114 Platform ve kurye listesi: Getir, Yemeksepeti, Delivery Hero (Yemeksepeti v2), Trendyol, Migros, Fuudy, mobil uygulama; dış kurye Hesap Kurye ve MaxiJett (hazırlama süresi 5–60 dk); `delivery_requests` [K pos/13:54; K kod/D:14, 63]

Yetki, oturum, çalışma biçimi, rapor
- KP-110 İki çalışma kipi: yerel ağ sunucusu (localhost/IP ve port ≥ 5000, SignalR) ya da bulut (ActionCable), olaylar aynı işleyicide; çevrimdışı satış kuyruğu bilinçli olarak yok [K pos/14:62-65, 92; K pos/13:72]
- KP-111 Yetki 15'ten fazla rol bayrağı, varsayılanlar tutarsız; cari hesaplar rotası korumasız; çıkış ve otomatik kilit sunucuya gitmiyor, personel oturumu tarayıcı deposunda [K pos/14:71-74; K kod/C:185-257]
- KP-115 Rapor API'si ve ekranı: ikram, kuver, iptal edilen ürün, fiyat değişikliği, masa özeti, personel satış, saatlik satış, kanal kırılımı, zayi (60'tan fazla rapor); 05:00 gün sınırı sunucuda; POS ekranında 10 kart, yalnız tarih süzgeci [K pos/13:52, 65-66; K pos/14:83; K kod/D:85-92]
- KP-128 POS arayüzü 8 dil (tr varsayılan; yeni anahtarlar yalnız tr ve en'de) [K pos/14:85; K kod/D:113]
- KP-129 POS'ta görevler (cevap zorunlu; fotoğraflı görev POS'tan tamamlanamaz) ve salt okunur vardiya listesi [K kod/D:104-109]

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
   `POS_CASH_DRAWER` (kasa aç/kapa, para giriş/çıkış, çekmece), `POS_DELIVERY`.
   Kardo karşılaştırmasıyla eklenenler (§2.1): `POS_WASTE`,
   `POS_MOVE_TABLE`, `POS_MERGE_TABLE`, `POS_MOVE_LINES`,
   `POS_ASSIGN_WAITER`, `POS_TABLE_TAKEOVER`, `POS_STOCK_OUT` (POS-3/4);
   `POS_UNPAID`, `POS_LOYALTY`, `POS_ACCOUNT_MANAGE`, `POS_PAYMENT_VOID`,
   `POS_PAYMENT_EDIT` (POS-5); `POS_REPORTS_VIEW` (POS-8). İkili yetkinin
   yanında rol limitleri (`PosRoleLimit`, POS-4).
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

- **Kardo karşılaştırması ekleri (POS-1b düzeltme PR'ı; ayrıntı §9):**
  - *Kapsam:* ödeme yöntemine bayraklar (`terminalType`: yok/nakit/kart/
    mobil/yemek kartı uygulaması; `printReceipt`, `openDrawer`,
    `showChangeCalculator`, `allowCloseWithoutIntegration`), kategoriye
    `parentId` (tek alt seviye) ve `showOnPos`, ürüne görsel, satış birimi
    (`PIECE`/`KG`), ek barkodlar (`PosMenuItemBarcode`), çok dilli ad
    (`nameI18n` JSON; arayüz yalnız Türkçe), toplu fiyat/KDV düzenleme ve
    Excel ile fiyat (içe/dışa), ileri tarihli fiyat (`effectiveFrom`).
    Satış ekranında kg ürüne ondalık miktar girişi (klavye ve tuş takımı) ve
    adet × ürün toplu girişi (Kardo'daki 2500 kalem sınırı ve yanıltıcı "25"
    mesajı olmadan, KP-87, KP-122).
  - *Kabul:* kg ürününde 0,350 girilir, satır tutarı kuruşa doğru yuvarlanır;
    ikinci barkod okutulunca aynı ürün eklenir; aynı barkod iki üründe
    olamaz (`409 BARCODE_TAKEN`); ileri tarihli fiyat o saatte pakete girer
    ve `SalePriceChange` yazılır; bayraklar paketle terminale iner (davranış
    POS-5/6/9'da).
  - *Test:* e2e `pos-catalog` genişler (alt kategori, ek barkod, kg,
    zamanlı fiyat, Excel içe alma hatalı satır raporu); birim `money.spec.ts`
    kg yuvarlama; web katalog formu.
- **Katalog düzeltmeleri (D1b)** için [kapsam ve testler](pos-d1b.md).
  Ürün formu POS-4 açık fiyatını ve POS-7 şube bazlı paket fiyatını kullanır.
  Kategori tipi ve görseli D1b-1 ile, toplu fiyatı geri alma D1b-3 ile geldi.
- **Kardo'dan iyi (somut):** menü değişikliği Kardo'daki gibi elle
  "POS'a aktar" gerektirmez, kaydedilince ETag ile terminale iner (unutulan
  yayın yok); ileri tarihli fiyat Kardo'da yok; fiyat değişikliği nedeniyle
  kendiliğinden raporlu.

- **REA ve kod incelemesi ekleri (`K pos/13`, `K pos/14`):**
  - *Kapsam:* (doğrulandı: pos/14) para sunucuda ve kuruşta, istemci fiyat
    göndermez (açık fiyat hariç); Kardo istemcisi ondalıklı satır toplamı
    gönderiyor ve hızlı eklemede varsayılan opsiyon fiyatını atlıyor (KP-96,
    `K pos/14:28`). (doğrulandı: pos/14) gösterilen toplam satırların gerçek
    toplamıdır; Kardo grubu "ilk satır fiyatı × adet" gösteriyor
    (`K pos/14:114`; `K kod/A:68`). **Toplu kalem sınırı tek sabit** (KP-122,
    POS-1b): sunucu sabiti terminal paketiyle iner, ızgara, barkod ve
    "adet × ürün" yollarının hepsinde aynı denetim; Kardo'daki 2500/25
    çelişkisi ve hızlı eklemede denetimsizlik tekrarlanmaz. (doğrulandı)
    yetki tek listeden (`lib/permissions.ts` + sunucu), varsayılan "yok"
    (KP-111). Tek dokunuşla nakit: para üstü hesaplayıcısı kapalı yöntemde
    ödeme tek dokunuştur (`docs/pos-1b.md:18`); tüm yöntemler için POS-5.
  - *Kabul:* sınır üstü adet her ekleme yolunda aynı `400` kodunu ve aynı
    sayıyı içeren mesajı alır; terminalin gönderdiği birim fiyat açık fiyatlı
    olmayan üründe yok sayılır; her `/satis` rotası ve uç aynı yetki adıyla
    denetlenir.

### POS-2: Opsiyon, porsiyon, set menü
- **Durum:** yapıldı (`docs/pos-2.md`, dal `pos/02-secenekler`). Kardo
  karşılaştırma eklerinden yapılmayanlar `docs/pos-2.md` "Bilinen eksikler"de.
- **Kapsam:** seçim grupları (zorunlu, en az/en çok, varsayılan, ek fiyat),
  porsiyon (boy) grubu, hazır notlar, set menü (slotlar, alternatif grup,
  slot fiyat farkı), menü ürünü detayı; dört opsiyon raporu.
- **Kardo:** KP-10, KP-14, KP-15, KP-16, KP-17, KP-18.
- **Veri:** `PosOptionGroup`, `PosOption` (`saleKey` → `StockRecipeOption`),
  `PosMenuItemOptionGroup`, `PosSetMenuSlot`, `PosSetMenuSlotItem`;
  `PosTicketLine.parentLineId` (opsiyon ve set bileşeni alt satır),
  `SaleItem.inBundle` dolar.
- **API:** `/pos/option-groups`, `/pos/set-menus`; komutlar `ADD_LINE`
  seçimlerle; rapor uçları `sales-reports` altında yeni dört tür.
- **Ekran:** ürün dokununca seçim penceresi (zorunlu grup tamamlanmadan
  ekle düğmesi kapalı), set menü adım adım; katalogda grup düzenleyici.
- **Kabul:** zorunlu seçim olmadan kalem eklenemez; set menü satışı stokta
  her bileşenin reçetesini düşer; opsiyon raporu seçenek başına adet ve ek
  ciroyu verir.
- **Testler:** e2e `pos-options` (fiyat, stok düşümü, rapor), birim seçim
  doğrulayıcı; web seçim penceresi.
- **Bağımlılık:** POS-1.
- **Kardo'dan iyi:** opsiyon maliyeti reçeteden (Kardo'da opsiyon slotlarının
  maliyete etkisi görülemedi); "en çok N seçim" ve slot fiyat farkı.

- **Kardo karşılaştırması ekleri (ayrıntı §10):**
  - *Kapsam:* grup seçim kipi tekli/çoklu (çokluda min/maks), müşteriye
    sorulan gösterim adı, öğe başına reçete/stok bağı ve "tüm öğelere
    uygula", restoran geneli grup + ürüne özel tek seferlik opsiyon,
    "opsiyonları adet boyunca dağıt" ve "eklemeden sonra seçimde kal"
    davranışları; set menüde slot kaynağı elle ya da kategoriden otomatik,
    tekrar seçim, alternatif grup, slot aktif/pasif, slotun kullanıldığı
    menüler listesi; menü ürününde KDV bileşenlerden ayrıştırılır; fişte tek
    satır bayrağı (POS-6 kullanır); porsiyon birinci sınıf (porsiyon başına
    fiyat, reçete katsayısı, barkod).
  - *Kabul:* çoklu grupta maks aşılınca ekle düğmesi kapalı; 3 adet ürün
    "adet boyunca dağıt" açıkken 3 ayrı opsiyon seçimi ister; %10 yiyecek +
    %20 içecek içeren menü satışında `SaleItem` KDV'si iki orana bölünür ve
    toplam kuruş kaybetmez; kategoriden beslenen slot kategoriye eklenen yeni
    ürünü kendiliğinden gösterir.
  - *Test:* birim seçim doğrulayıcı (tekli/çoklu/min/maks/tekrar), birim
    menü KDV ayrıştırma (özellik tabanlı: bileşen KDV'leri toplamı = satır
    KDV'si), e2e `pos-options` (porsiyon reçete katsayısıyla stok düşümü).
- **Kardo'dan iyi (somut):** porsiyon ayrı kavram (Kardo'da yok); slot fiyat
  farkı ve varsayılan seçim; slotun hangi menülerde kullanıldığı görünür
  (Kardo'da görünmüyor); koşullu opsiyon ("A seçilirse B grubu") POS-2b'ye
  aday.

- **REA ve kod incelemesi ekleri (`K pos/13`, `K pos/14`):**
  - *Kapsam:* (doğrulandı: pos/14) Kardo'da normal üründe varyant grubunun
    en azı yalnız başlıkta yazıyor, zorlanmıyor; en çoğu zorlanıyor
    (`K kod/A:53`); bizde ikisi de zorunlu. Set menü slotunda en az boşsa 1,
    en çok = max(1, en az, en çok); alternatif grup tek adım (`K kod/A:60`).
    Menü tükenmesi grup farkında: bağımsız slotun bütün seçenekleri ya da
    alternatif grubun bütün dalları bitince menü satılamaz (`K kod/A:63`).
    "Opsiyonları adet boyunca dağıt" (POS-2b): tartılı, ondalık, menü ve
    adet ≤ 1 kapsam dışı, grubun en çoğu adetle çarpılır, adet düşürülünce
    taşan seçim reddedilir (`K kod/A:57`). Ön tanımlı notlar panel API'sinde
    ayrı kaynak (`pre_defined_notes`, `K pos/13:49`; KP-10 doğrulandı).
  - *Kabul:* en az 2 seçimli grupta tek seçimle ekleme `422`; slotunun bütün
    seçenekleri tükenmiş menü terminalde pasif ve barkodla eklenemez;
    dağıtım açıkken 3 adet ürüne 4 ekstra (grup en çoğu 1) reddedilir.

### POS-3: Salon, masa planı, adisyon, canlı güncelleme
- **Kapsam:** bölümler ve masalar, sürükle bırak plan düzenleyici, masa
  durumu (boş, dolu, hesap istendi, uzun süredir açık), adisyon açma,
  kişi sayısı, garson atama, adisyon kilidi (düzenleme kirası), canlı
  güncelleme; adisyonu olmayan masaların listesi.
- **Kardo:** KP-01, KP-02, KP-03, KP-06, KP-11 (cihazlar arası kısım).
- **Veri:** `PosArea`, `PosTable` (konum, şekil, kapasite), `PosTicket.tableId`,
  `guestCount`, `waiterMembershipId`, kira alanları `lockMembershipId`,
  `lockTerminalId`, `lockSince`, `lockExpiresAt` (kilit personel bazlı).
  `Sale.tableKey` artık gerçek masa kimliğinden.
- **API:** `/pos/areas` (bölüm; `PUT /pos/areas/:id/layout` yerleşim kaydı:
  tekil masa ekleme/silme/taşıma bununla; `POST /pos/areas/:id/tables` toplu
  masa; `PUT /pos/areas/:id/tables/order` masa sırası), `PATCH /pos/tables/:id`
  (masa arşivi / geri alma), `POST /pos/tables/:id/clean` (terminal: masa
  temizlendi). Ayrı bir genel `/pos/tables` CRUD ucu yok: masalar krokiyle
  birlikte kaydedilir. `GET /pos/stream` (SSE, şube başına; `@Res()` ile elle
  yazılır, `@Sse` yerine — başlıkla kimlik ve 15 sn ping için; yeni bağımlılık
  yok; bağlantı koparsa 5 sn yoklamaya düşer; çok süreçte PostgreSQL
  LISTEN/NOTIFY köprüsü), `POST /pos/tickets/:id/lock|unlock`.
- **Ekran:** masa planı `/satis` içinde bir görünümdür (ayrı `/satis/salon`
  rotası yok: PIN sonrası açılış sayfası ve "Masalar" düğmesiyle açılır),
  `/panel/satis-ekrani/salon` düzenleyici, `/panel/satis-ekrani/tukenenler`
  şubenin tükendi listesi.
- **Kabul:** iki terminal aynı adisyonu aynı anda değiştiremez (ikincisi
  "X'te açık, salt okunur" görür, kira 60 sn sonra düşer); masa durumu
  diğer terminale 2 sn içinde yansır; masa raporu gerçek masa listesini
  (hiç açılmayanlar dahil) gösterir.
- **Testler:** e2e `pos-tables`, `pos-lock` (eşzamanlı iki istek, 409),
  `pos-stream` (olay sırası); web plan düzenleyici.
- **Bağımlılık:** POS-1.
- **Kardo'dan iyi:** masada açık kalma süresi ve tutar plan üzerinde; uzun
  açık adisyon uyarısı; boş masa listesi (38. aşamada yapılamamıştı).

- **Kardo karşılaştırması ekleri:**
  - *Kapsam:* **terminal profilleri** (`PosTerminalProfile`: kasa, salon,
    bar, el terminali; ayarlar işletme → profil → terminal kalıtımıyla):
    satış modları (masalı/hızlı), sipariş sonrası yönlendirme (PIN ekranı /
    masa planı / adisyonda kal), PIN sonrası açılış sayfası, otomatik kilit
    10–180 sn (POS-1'deki sabit 5 dk bunun varsayılanı olur), masa açılışında
    müşteri adı ve kişi sayısı sor, ödeme bitince masayı kapat, açık masaları
    göster, "Benim masalarım" sekmesi. Masa: **çoklu adisyon** (masa başına
    birden çok açık adisyon, ayarla), **renk zamanlayıcıları** (bölüm başına
    eşik dakika → renk) ve zengin durumlar (boş, açık, sipariş bekliyor, hesap
    istendi, ödeniyor, temizlenecek), masa kartında tutar/kişi/geçen süre/son
    siparişten beri süre/garson. Plan düzenleyici: ızgaraya yapıştırmalı
    serbest yerleşim, şekil (dikdörtgen/daire), boyut, döndürme, sandalye
    sayısı, aksesuarlar (kasa, kapı, bölücü, tuvalet …), "POS'ta plan / liste"
    anahtarı. Kilit personel bazlı; kim, hangi cihazda, ne zamandan beri
    görünür; **devral** (`POS_TABLE_TAKEOVER`) karşı terminale bildirim olarak
    gider. POS'tan **ürün tükendi** işaretleme (`POS_STOCK_OUT`), SSE ile tüm
    terminallere yayılır.
  - *Kabul:* profil "bar" olan terminal PIN sonrası hızlı satışa, "salon"
    masa planına açılır; profilde değişiklik yapılınca terminal 2 sn içinde
    yeni ayarı alır; çoklu adisyon kapalıyken dolu masaya ikinci adisyon
    açılamaz (`409 TABLE_OCCUPIED`); 30/60 dk eşikli masa doğru renge döner
    (saat sahte); yetkisiz kişi devralamaz, yetkili devralınca eski sahibin
    terminali salt okunura düşer ve olay günlüğüne yazılır; tükendi ürün
    diğer terminalde eklenemez (`POS_ITEM_UNAVAILABLE`).
  - *Test:* e2e `pos-profiles` (kalıtım), `pos-tables` (çoklu adisyon,
    renk eşiği), `pos-lock` (devralma), `pos-stock-out`; birim renk eşiği
    seçici; web plan düzenleyici (sürükle, döndür, aksesuar).
- **Kardo'dan iyi (somut):** Kardo'da ayarlar yalnız işletme genelinde
  (`K pos/06:39`), bizde terminal profili; Kardo masa durumu Boş/Dolu, bizde
  6 durum; kilit sahibi ve süresi görünür.

- **Kayıtlardan POS-3'e eklenenler (POS-3 kodlanırken, `docs/pos-3.md`):**
  Kardo karşılığı KP-01, 02, 03, 06, 07, 11, 56, 57, 58, 59, 60, 61, 85.
  Kardo kayıtlarında olup bu bölümde yazılmayanlar POS-3'e alındı: bölüm
  başına "POS'ta kroki/liste" anahtarı; Kardo'nun ızgara boyutları (5×8 …
  13×21) ve on aksesuarın tam listesi; toplu masa ("Masa Adedi"); bölüm ve
  masa sürükle sıralama ve arşivi (masa sırası ve masa arşivinin geri alınması
  geriye dönük düzeltmede geldi: bölüm detayında "Masalar (n)" listesi); açılışta kişi sayısının *zorunlu*
  olabilmesi ve müşteri adı (`customerName`); masa kartında garson adı
  anahtarı; köprü terminal ("Bağlı bulunduğu terminal"), görünüm seçeneğinde
  "ekrana göre", garson çağrısında zil; `POS_ASSIGN_WAITER` (Kardo "masayı
  başka personele atayabilir") POS-3'te `SET_WAITER` ile; açık adisyonlar
  panelinde açık toplam. Çelişkilerin kararı: kilit **personel bazlı** (veri
  alanları kişi + terminal + süre); masa durumları altı (boş, temizlenecek,
  sipariş bekliyor, açık, hesap istendi, ödeme alınıyor); renk zamanlayıcısı
  işletme geneli + bölüme özel (fark); otomatik kilit 0 (kapalı) ya da
  10–3600 sn, varsayılan 300 sn (POS-1 davranışı); Kardo'nun 10–180 sn
  seçenekleri panelde hazır. Kalanlar: "ödeme tamamlanınca adisyonu kapat"
  POS-5, "hesap yazdırılınca renk" POS-6, tükendinin gün sonunda sıfırlanması
  POS-8 adayı.
- **`K pos/10` ekleri (POS-3):** terminal profiline Kardo'nun altı türüne
  karşılık **rol** alanı (sipariş terminali, kasa, müşteri ekranı, KDS,
  kiosk, yazdırma köprüsü); köprü atanabilir ve kasa ajanı keşfiyle önerilir;
  görünüm (masaüstü/tablet/telefon), ürün fotoğrafı, sipariş zili, ekran
  klavyesi, garson çağrısı alma anahtarları. Tükendi işareti **opsiyon
  öğesi** düzeyinde de. Kilit, onay bekliyor ve ÖKC'de durumları masa
  kartında kalıcı rozet. *Kabul:* rolü "sipariş terminali" olan cihazda
  ödeme düğmesi yoktur ve `PAY` komutu `403 TERMINAL_ROLE`; tükendi opsiyon
  seçim penceresinde pasif. *Test:* e2e `pos-profiles` rol kuralları.

- **REA ve kod incelemesi ekleri (`K pos/13`, `K pos/14`):**
  - *Kapsam:* **Kilit (KP-100):** Kardo 4 sn kalp atışı, 500 ms bırakma
    gecikmesi (adisyon → ödeme ekranı geçişinde kilit düşmesin), devralma ve
    `423` sebebiyle çalışıyor; yalnız "personel kilidi" ekrandan atar, ÖKC-TSM
    kilidi ve kapanmış adisyon yalnız bilgi verir (`K pos/14:40-43`;
    `K kod/A:134-138`). Bizde 60 sn kira, 20 sn yenileme (`docs/pos-3.md:232`):
    **bilinçli fark** — devralma anında SSE ile karşı terminale gider, bu
    yüzden 4 sn'lik sık yoklamaya gerek yok; terminal kapanırsa kira en geç
    60 sn'de düşer. Kilit hatası istemciye **sebep koduyla** gelir (personel
    kirası `409 TICKET_LOCKED`, ÖKC kilidi `423 TICKET_FISCAL_LOCKED` POS-9,
    kapanmış adisyon `TICKET_CLOSED`). (doğrulandı: pos/14) Kardo'da açık adisyona
    başka cihazdan canlı kalem itilmiyor, tek yazar kilitle sağlanıyor
    (`K kod/A:141`); bizde SSE `ticket` olayı + kira. **Renk zamanlayıcısı
    tabanı:** Kardo süreyi son siparişten sayar, hesap fişi basılınca 5 dk
    gri (`K kod/A:145`); bizde taban seçilebilir (açılış / son sipariş), fiş
    sonrası renk POS-6. **Ürün günlük satış limiti** (KP-123): haftanın
    gününe göre adet, dolunca ürün terminalde kilitli (tükendi ile aynı
    yol). (doğrulandı: pos/14) taşıma yalnız boş masaya, birleştirme dolu
    masaya, kalem taşıma ikisine de (`K pos/14:88`). (doğrulandı) çoklu
    adisyon ve zorunlu kişi sayısı modalı (`K kod/A:28-29`). Masadan çıkışta
    Kardo taslak için "onayla ve çık / sil ve çık / vazgeç" sorar
    (`K kod/A:26`); bizde kira bırakılınca taslak kayda geçer
    (`docs/pos-4.md:17`) — fark, terminalde çıkış uyarısı yeterli.
  - *Kabul:* devralınan terminal SSE olayıyla anında, SSE yoksa en geç bir
    yenileme aralığında (20 sn) salt okunura düşer; kilit yanıtı sebep kodu
    taşır ve yalnız personel kirasında terminal masa planına döner; günlük
    limiti 20 olan ürünün 21. eklemesi `POS_ITEM_UNAVAILABLE`, ertesi iş
    günü açılır; renk tabanı "son sipariş" seçiliyken yeni kalem rengi
    sıfırlar (saat sahte).

- **[D1d doğrulaması](pos-d1d.md)** — C·P3-01…19 ve D3-1…13 için
  kanıtlar, Kardo farkları ve kalan bağımlılıklar burada izlenir. Onay
  rozeti POS-10c taleplerinden gelir. ÖKC durumu POS-9'a bağlıdır.
- **[D1a ve D1d ortak kabulü](pos-d1a.md)** — Günlük sınır dolunca satış
  durur. Salonda ve satışta tükendi anahtarı yalnız elle konan işareti
  gösterir. Masa adında terminal klavyesi açıkken dokunmayla tek klavye
  açılır ve seçili metin değiştirilebilir.
  POS-6'nın sağladığı `billPrintedAt` ile renk eşiği beş dakika gizlenir.
  Bu saat yazdırma kuyruğuna ekleme anıdır.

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

- **Kardo karşılaştırması ekleri:**
  - *Kapsam:* yetkiler ayrışır: `POS_MOVE_TABLE`, `POS_MERGE_TABLE`,
    `POS_MOVE_LINES`, `POS_ASSIGN_WAITER`, `POS_WASTE` (zayi `POS_VOID`'den
    ayrı), `POS_TREAT`, `POS_DISCOUNT`, `POS_PRICE_OVERRIDE`; yeni rolde
    taşıma/birleştirme/ürün taşıma varsayılan açık. İşlem başına **not/sebep
    zorunluluğu** ayarı (ikram, zayi, iptal, indirim, fiyat). Tanımlı
    **indirim türleri**, izinli oranlar, "yalnız tanımlı indirim". **Rol
    limitleri** (`PosRoleLimit`: indirim %, ikram ₺/gün, iptal adedi/gün);
    limit aşılınca onay. **Onay kuralları** (`PosApprovalRule`, şube başına):
    Kardo'nun 7 işlemi + iade, eşik (≥, 0 = her zaman), taslak kalem ve
    otomatik promosyon muaf, onaycı kendi işleminde muaf; bu aşamada onay
    yerinde PIN ile, uzaktan kanal POS-10'da. **Açık fiyatlı ürün** (Kardo
    "dinamik fiyat"): satışta fiyat sorulur, `PRICE_OVERRIDE` kuralına tabi.
    **Servis ücreti** sabit/yüzde/kişi başı, otomatik. **Tek promosyon
    motoru** (`PosPromotion`: koşul ürün/kategori/sepet tutarı/kanal/müşteri,
    zaman tarih/gün/saat (gece yarısını aşabilir), etki yüzde/tutar/X al Y
    öde/sabit fiyat, öncelik, birleştirilebilir mi); happy hour ve süreli
    indirim bunun şablonu. Büyükse POS-4b olarak ayrı PR.
  - *Kabul:* garson %10 limitle %15 indirim yapamaz, yöneticinin PIN'iyle
    yapar ve onaylayan kayda geçer; not zorunluyken notsuz ikram
    `422 NOTE_REQUIRED`; zayi edilen kalem stokta zayi hareketi, raporda
    "zayi" olarak ayrı görünür; aynı sepette iki promosyon önceliğe göre
    uygulanır, birleştirilemeyen ikincisi uygulanmaz ve adisyonda "neden"
    açıklaması görünür; happy hour 17:00–19:00 dışında uygulanmaz.
  - *Test:* e2e `pos-ticket-ops` (her yetki ayrı), `pos-role-limits`,
    `pos-approval-rules` (eşik, muafiyetler), `pos-promotions`; birim
    promosyon motoru (öncelik, birleştirme, gece yarısı aşan saat), birim
    servis ücreti kişi başı.
- **Kardo'dan iyi (somut):** Kardo'da kampanya, happy hour ve süreli indirim
  üç ayrı ekran ve çakışma kuralı yok; bizde tek motor, öncelik ve "neden bu
  indirim" açıklaması. Kardo yetkileri ikili; bizde rol başına tutar/adet
  limiti.
- **Canlı inceleme ekleri (POS-4 uygulaması, `K pos/10-12`, `KK` POS onayları
  ve indirim türleri):**
  - *Kapsam:* kalem menüsü Kardo'daki beş işlemin (İkram, İptal, Atık,
    İndirim, Ürünleri Taşı) karşılığı + fiyat değiştir. Adet bazlı işlem
    (Kardo gruplu satırı tek tek açıyor; bizde kısmi adet). Boş masaya ürün
    taşıyınca yeni adisyon açılır. Taslak (kayda geçmemiş) kalem onaydan ve
    sebepten muaf, kayda geçmiş kalem `REMOVE_LINE` ile değil iptal/zayi ile
    çıkar. Ödemesi alınmış adisyon iptal edilemez ve birleştirilemez (Kardo'da
    tek onayla silme yolu açık). İndirim kaldırılabilir (Kardo'da
    kaldırılamıyor) ve izi kalır. Taşıma/birleştirmede onay özeti ve 30 dk
    geri alma. Sebep her işlemde listeden (Kardo'da isteğe bağlı not); hatalı
    onay PIN'i kaydı ve kilidi. Değiştirilemez olay günlüğü ve "İşlem
    günlüğü" (şüpheli işaretleri). Zayi stokta reçeteyle zayi hareketi.
  - *Aşamaya bırakılanlar:* tek promosyon motoru POS-4b (ayrı PR); ödeme
    silme ve iade kuralları POS-5 (kural kaydı hazır); uzaktan onay POS-10;
    taşıma/birleştirme/iptal yazdırma ve "ikramlar ortalamaya katılmasın"
    POS-6.
  - *Ayrıntı:* `docs/pos-4.md`.
- **REA ve kod incelemesi ekleri (`K pos/13`, `K pos/14`):**
  - *Kapsam (onay kapısı, KP-98/99):* (doğrulandı: pos/14) Kardo modeli
    bizimkiyle aynı yönde: kararı sunucu verir, istemci yalnız sebep ve
    "onay iste" bilgisini ekler (`K pos/14:33-36`). Benimsenen kurallar ve
    kaynakları: **7 işlem türü** `item_cancel, receipt_cancel, treat,
    price_change, payment_removal, waste, discount` (Kardo
    `helpers/posActionRequests.js:6`; `K kod/C:127`); **eşik ≥ tutar, 0 = her
    zaman** (panel POS onayları `K pos/07:6-19`, `KK 03:134-169`); **taslak
    kalem kapı dışında**, iptal kapısı yalnız mutfağa/kayda geçmiş kaleme
    (`helpers/posActionRequests.js:22-32`; `K kod/A:86`). Düğme üç kipte:
    yetkili → doğrudan; yetkisiz ama kural açık → "Onay iste"; ikisi de yok →
    gizli (`K kod/A:74`). Kural açıkken işlem **her seferinde sebep** ister
    (Kardo eşiği istemcide bilmediği için; `K kod/C:141`); bizde sebep zaten
    her işlemde listeden. Sunucu ayar değiştiyse "sebep gerekli" deyip bir
    kez yeniden gönderim (`K kod/C:142`) bizde `422 NOTE_REQUIRED` +
    terminalin pencereyi açıp yeniden göndermesi. **Yerinde PIN** (doğrulandı:
    `K pos/14:36`; Kardo yanıtları 401 geçersiz PIN, 429 çok deneme, 422
    onaycı değil / zaten karar verilmiş, `K kod/C:157`) bizde 5 hatada 15 dk
    kilit. PIN alanı tarayıcı/WebView parola önerisi çıkarmamalı (Kardo düz
    metin + maske kullanıyor, `K kod/C:159-162`). **Kardo'da süre aşımı yok**
    (`K pos/14:39`; `K kod/C:183`): uzaktan talepte süre ve iptal POS-10'da;
    yerinde PIN akışı zaten eşzamanlı. **Geri alma kapı dışında**: Kardo'da
    ikram geri alma, indirim kaldırma ve servis ücreti kaldırma onaysız
    (`K pos/14:38`); bizde servis ücreti kaldırma kural ve günlükte,
    `UNTREAT` ve `REMOVE_DISCOUNT` işlem günlüğünde ve yetkiye bağlı olmalı
    (kontrol edilmeli: `REMOVE_DISCOUNT` için yetki denetimi). Kardo'da
    "Onay iste" kipindeki kişi indirimi sıfırlayamaz (`K kod/A:94`).
  - *Kapsam (işlemler):* **Kuver** = kişi başı servis ücreti (doğrulandı:
    panel raporu `couvert_summary`, `K pos/13:52`); Kardo kişi sayısını
    uygularken sorar (`K kod/A:100`), bizde kişi sayısı yoksa 1 sayılıp
    uyarılıyor (`docs/pos-4.md:53`) — terminal kişi sayısını sormalı. **Zayi**
    (doğrulandı: `wasted_products`, `K pos/13:51`; Kardo'da geri alma yok,
    `K kod/A:91`). **İndirim:** Kardo'da kalem indirimi oran 0 ile
    kaldırılabiliyor, adisyon indirimi ayrı uçla; istemci yüzde > 100, tutar
    > hedef, negatif değeri engellemiyor (`K kod/A:94-98`); bizde istemci ve
    sunucu doğrulaması. **Fiyat değişikliği:** sebep zorunlu (ayar, onay kipi
    ya da kural açıkken), yanıtta değişen/atlanan kalem sayısı
    (`K kod/A:102-105`). **Taşıma/birleştirme** (doğrulandı: `K pos/14:88`).
    İki adisyonda da sadakat kartı varken birleştirme reddedilir (Kardo 422,
    `K kod/A:111`) — POS-5'te sadakat bağlanınca. **Raporların karşılığı:**
    Kardo'nun ikram, kuver, iptal edilen ürün, fiyat değişikliği ve masa
    özeti raporları (`K pos/13:52`, `K pos/13:65-66`) bizde işlem günlüğünün
    süzgeçleri (ikram, iptal, zayi, fiyat) + 38. aşama raporları; kuver ve
    masa özeti POS-8.
  - *Kapsam (POS-4b, promosyon motoru):* panelde ayrı kaynaklar
    `timed_discounts` (zamanlı indirim), `happy_hours`, `pos_campaigns`,
    `shop_discounts`, `discount_types` (`K pos/13:49`) tek motorun
    şablonlarıdır. Kardo'da happy hour satış indiriminin üzerine yazar
    (`K kod/A:51`) — bizde açık öncelik. Kampanyalı ürün eklenirken kampanya
    seçimi zorunlu (`K kod/A:50`). Kural açıkken kapılı indirimle eklenen
    kalem **indirimsiz eklenir, talep açılır** (`K kod/C:145`; `K kod/A:66`).
    Otomatik promosyon onaydan muaf (§2.1 KP-42).
  - *Kabul:* kural açık + yetkisiz kişide düğme "Onay iste" görünür, kural
    kapalı + yetkisiz kişide görünmez (terminal paketindeki kural ve yetkiden);
    eşiği 0 olan türde her işlem, eşiği 100 ₺ olan türde 100,00 ₺ işlem
    onaya düşer, 99,99 ₺ düşmez; taslak kalem iptali sebepsiz ve onaysız;
    `UNTREAT`, `REMOVE_DISCOUNT` ve servis ücreti kaldırma işlem günlüğünde
    yapanla görünür, yetkisiz kişi `403` alır; elle %120 indirim ve hedef
    toplamdan büyük tutar terminalde engellenir, sunucuda `400
    POS_DISCOUNT_INVALID`; kişi başı servis ücreti kişi sayısı girilmeden
    uygulanmaz ya da terminal sorar; POS-4b'de happy hour + satış indirimi
    çakışmasında öncelik kuralı ve "neden" açıklaması görünür.
- **POS-4b ekleri (yapıldı, `pos/04b-islem-ekleri`):**
  - *Kapsam:* onay kuralı şube başına (şube kuralı işletme kuralını ezer,
    `inherit` ile dönüş); onaycı yoksa kural kaydedilmez (422
    `APPROVER_REQUIRED`), çalışma anında 403 `POS_NO_APPROVER`; 30 günlük
    kural önizlemesi; onay geçmişi sayfası (süzgeç, bağlam kartı, medyan
    karar süresi). `UNDO_REMOVE` (silme, iptal, zayi; 15 sn) ve `UNDO_MOVE`
    (ürün ve masa taşıma; 30 dk). Kişi başı serviste kişi sayısı sorulur.
    `POS_PRICE_INCREASE`; çoklu kalemde fiyat değişikliği. İkram maliyeti
    reçeteden; zayi nedenleri stokla ortak, stok zayi kaydında adisyon no.
    İndirim türünde üst sınır, açıklama zorunlu, rol kısıtı, aktif/pasif,
    kullanım. Promosyonda elle ve kuponla uygulama, kullanım sınırı,
    "n birincil → m ikincil" koşulları, gün başına program, aktif/pasif ve
    arşiv, kullanım ve ciro, bitiş özeti, simülatör, öncelik sırası.
    Satış ekranında "Kampanya seçiniz", uzun basış/sağ tık menüleri, masa
    planında sürükle-bırak.
  - *Kabul:* şube kuralı yalnız o şubede onaya düşürür; onaycısız kural
    422; silinen ve zayi edilen kalem 15 sn içinde yapan kişi tarafından
    geri alınır, stok hareketi düzelir; elle kampanya seçilmeden uygulanmaz;
    hatalı ya da sınırı dolmuş kupon 400 `POS_COUPON_INVALID` ve nedeni;
    simülatör veritabanına yazmaz.
  - *Aşamaya bırakılanlar:* uzaktan talep, süre aşımı, onaycı başına
    bildirim kanalı ve kişi olarak onaycı seçimi POS-10; ödeme silme ve
    iade kuralının uygulanması, `POS_TAKE_PAYMENT`, ödemeli adisyonda iade
    akışı, sadakat kartı barkodu POS-5; taşıma/birleştirme/iptal fişi,
    mutfak fişinde "ZAYİ", işlem notunun fişte görünmesi
    (`note_visible_on_print`) POS-6; ikram, fiyat, sebep, kuver ve masa
    raporları, "ikramlar ortalamaya katılmasın", para çekmecesi POS-8;
    kupon QR'ı POS-7.
  - *Ayrıntı:* `docs/pos-4b.md`.

### POS-5: Ödeme, hesap bölme, iade
- **Durum:** yapıldı (`docs/pos-5.md`); yapılmayanlar orada. Kardo oylaması `docs/pos-kardo-cizelge.md` §9.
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
  D1-4 ve D1-10 korunur. Yöntemler paneldeki sırada görünür. Hızlı yöntem
  tek dokunuşta ya da kendi kısayoluyla tam tutarı alır. F2, F4 ve F6
  ayrılmıştır. F7 ödeme ekranını açar. Cihaz onayı gerekiyorsa satış
  başarılı yanıt gelince kapanır. Önceki adisyonlarda ödeme durumları,
  yetkili iade ve yeniden açma aynı POS-5 kurallarını kullanır.
- **Testler:** birim `split.spec.ts` (özellik tabanlı: toplamlar her zaman
  eşit), e2e `pos-payments`, `pos-refund`, `pos-split`; web ödeme ekranı.
- **Bağımlılık:** POS-1; hesap bölme kaleme göre için POS-3.
- **Kardo'dan iyi:** kaleme göre bölmede parçalar QR ile müşterinin
  telefonunda gösterilebilir (ödeme değil, döküm); kart terminali yanıtı
  fişe kendiliğinden işlenir; bekleyen ödeme ekranda ayrı durur.

- **Kardo karşılaştırması ekleri:**
  - *Kapsam:* ödeme yöntemi iki katman: **tür** (nakit, kart, yemek kartı,
    mobil, online, ödenmez, sadakat, cari) + **sağlayıcı** (Multinet,
    Pluxee/Sodexo, Edenred/Ticket, Setcard, Metropol vb. yapılandırmayla
    eklenir; Kardo'da küme kapalı). Sistem yöntemleri: **Ödenmez**
    (`POS_UNPAID`; ciroya girmez, ikram gibi raporlanır, nedenli) ve
    **Sadakat ödemesi** (puanla ödeme, `POS_LOYALTY`). **Personel puanıyla
    ürün** ve günlük ücretsiz içecek (`KP-64`). Cari: "cari hesap aktif",
    müşteri başı limit ve "negatif bakiyeye izin", `POS_ACCOUNT_MANAGE`.
    **Ödeme silme/düzenleme** POS'ta (`POS_PAYMENT_VOID`, `POS_PAYMENT_EDIT`,
    POS-4 onay kuralına tabi). Yöntem bayrakları davranışa bağlanır: para üstü
    hesaplayıcı, terminale gönderme. **Tutar eşitliği zorunlu:** adisyon
    toplamı (kalemler − indirim + servis) ödemelere kuruşu kuruşuna eşit
    olmadan kapanmaz; Kardo'daki "ödeme doğrulamasını kapat" ayarı bizde
    yoktur. Ödeme kaynağı alanı (terminal / QR / ÖKC-TSM / elle).
  - *Kabul:* ödenmez ödemeyle kapanan adisyon ciroda 0, ikram raporunda liste
    değeriyle görünür; puanla ödemede üye puanı düşer, iptalde geri gelir;
    limiti dolan cariye ödeme `422 ACCOUNT_LIMIT`; 0,01 ₺ eksik ödemeyle
    kapatma `409 TICKET_UNBALANCED`; 38. aşamanın "tutar hatalı adisyonlar"
    listesi POS satışları için boş kalır.
  - *Test:* e2e `pos-payments` (her tür), `pos-unpaid`, `pos-loyalty-pay`,
    `pos-account-limit`, `pos-balance-guard`; birim tutar formülü.
- **Kardo'dan iyi (somut):** Kardo tutar hatasını 0,20 ₺ eşikle sonradan
  yakalar (`K pos/08:12`), bizde oluşamaz; yeni yemek kartı yapılandırmayla
  eklenir; görsel hesap bölme (kalem sürükle, kişiye eşit, tutar gir).

- **`K pos/10` ekleri (POS-5):** kısmi ödeme (adisyon açık kalır, kalan
  görünür), "online ödendi" ve "kapıda ödeme" türleri (POS-7 paketle),
  banka QR ödemesi sağlayıcı arayüzünde yer tutucu, **ödenmiş kalem koruması**
  (ödemesi silinmeden kalem kaldırılamaz), ödeme alınıp masa kapanamadığında
  açık durum ve yeniden deneme. *Kabul:* ödenmiş kalemi kaldırma
  `409 LINE_PAID`; kısmi ödemeden sonra kalan tutar her terminalde aynı.
  *Test:* e2e `pos-payments` (kısmi, ödenmiş kalem).

- **REA ve kod incelemesi ekleri (`K pos/13`, `K pos/14`):**
  - *Kapsam:* **Tek dokunuşla tam ödeme** (KP-105): hızlı ödeme yöntemi
    düğmesi kalanın tamamını o yöntemle kapatır (`K pos/13:40`; Kardo
    `fast_payment_enabled` + yöntemde `is_fast_payment_method`, yöntem başına
    F1–F12 kısayolu, `K kod/B:45-48`); POS-1b'deki "hesaplayıcısız nakitte
    tek dokunuş" (`docs/pos-1b.md:18`) bütün yöntemlere genişler, adisyon
    yüklenmeden tetiklenmez. **Ödemeye geçiş şartı** (KP-97): taslak kalem ve
    bekleyen marş kalmamalı (`K pos/14:31`); kapatma kalan kuruşla tam 0
    olunca (Kardo ondalıklı `=== 0.0`, `K kod/A:155`). **Üç ödeme biçimi**
    (KP-102): tam (kalem kimliği gönderilmez; Kardo'da gönderilince
    indirimli adisyon kısmi sayılıyor), kalem bazlı, serbest tutar
    (`K pos/14:48-49`). **1/n bölme** 2–999 kişi, her ödemeden sonra kalan
    kalan kişiye yeniden bölünür, kuruş farkı son kişide (benimsendi; Kardo
    `helpers/splitPayment.js:4, 21-45`; `K kod/B:27-29`); kasiyer farklı tutar
    yazınca bölme biter. **Para üstü kaydı** (KP-103): alınan nakit ve para
    üstü işleme yazılır (Kardo'da yalnız ekranda, `K pos/14:52`), fazla ödeme
    ve eksik nakit terminalde uyarılır. **Bahşiş** bizde var, Kardo'da yok
    (düzeltildi: `K pos/14:97`). **Bekleyen kart ödemesi** (KP-104): 10. sn
    "Kontrol et", 90. sn "Kapat" (iptal değil, ödeme beklemede kalır)
    kalıbı + "bekleyen ödemeler" listesi; banka QR durumu yoklaması
    sağlayıcı arayüzünde. **İade ve ödeme silme** (KP-106): Kardo'da iade =
    ödeme kaydını silmek (onay kapılı, cihaz iadesi beklemesi, Pavo ön
    izni); bizde ödeme silme ve iade belgesi ayrı, ikisi de onay kuralında;
    kapalı adisyonu **yeniden açma** da kuralda (Kardo'da kapısız,
    `K kod/B:200`); adisyon geçmişinde tarih/masa/personel/yöntem süzgeci.
    **Ödenmiş kalem koruması** (yukarıdaki `K pos/10` eki) doğrulandı:
    `K kod/A:88`. **Tutar uyuşmazlığı** (KP-116, doğrulandı: `K pos/13:47`,
    `K pos/13:67`): bizde eşitlik olmadan kapanmaz; uyuşmazlık listesi POS
    satışında boş kalır (POS-8'de gün sonu satırı). **Sadakat** (KP-126):
    açık adisyondaki ödül harcanabilir bakiyeyi rezerve eder; sadakatli
    adisyonda izinsiz yöntem pasif; elle indirim ile sadakat indirimi aynı
    adisyonda birlikte olmaz. **Cari** (KP-127): tahsilat yöntemleri nakit,
    kart, EFT, hesaba ödendi, diğer; müşteri seçilmeden ve limit aşılınca
    tamamlanamaz; cari ekranı `POS_ACCOUNT_MANAGE` ile korunur (Kardo'da rota
    korumasız, `K pos/14:73`).
  - *Kabul:* taslak kalemli ya da bekleyen marşlı adisyonda ödeme ekranı
    açılmaz ve neden gösterilir; hızlı ödeme düğmesi kalanın tamamını tek
    istekte kapatır, adisyon yüklenmeden tetiklenmez; indirimli ve servis
    ücretli adisyonda tam ödeme "kısmi" işaretlenmez; 1000 ₺ / 3 kişi →
    333,33 + 333,33 + 333,34; 1/n'de 1 ya da 1000 kişi reddedilir; nakitte
    alınan ve para üstü kayıtta, eksik nakitle tamamlama uyarı ister;
    90 sn sonra "Kapat" ödemeyi iptal etmez, ödeme "bekleyen"de kalır;
    yeniden açma kural açıkken onaysız yapılamaz; ödenmiş kalemi kaldırma
    `409 LINE_PAID` (yukarıda); cari ekranına yetkisiz giriş `403`.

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
- **Kabul (Kardo çizelgesi B·S8 ve §7):** marş açılıp kapatılabilir (işletme
  ayarı `coursesEnabled`) ve marş adları işletmeye göre özelleştirilir
  (`courseNames`, ör. "Başlangıç, Ana yemek, Tatlı"); satış ekranı, KDS ve mutfak
  fişi bu adları gösterir. e2e `pos-kitchen` "marş adları".
- **Kabul (Kardo çizelgesi B·A1, D2b-2):** `printAsSingleLine` işaretli menü
  ürünü adisyon/ön hesap fişinde tek satır basılır ("Öğle Menüsü ×2 · tutar";
  bileşenler ve seçenekleri yazılmaz, KDV dökümü bileşen oranlarıyla kalır);
  işaretsiz menüde bileşenler girintili alt satırdır. Mutfakta (KDS ve mutfak
  fişi) menü bileşeni kendi istasyonuna **ayrı kart** olarak gider (menü adı
  kartın üst bilgisinde), aynı menünün bileşenleri birlikte "hazır" sayılmaz.
  e2e `pos-kitchen` "tek satır menü fişi" ve "bileşen kartı" testleri; birim
  fiş şablonunun anlık görüntüsü iki biçimi de kapsar.
- **Testler:** e2e `pos-kitchen` (yönlendirme, iptal fişi), birim fiş
  şablonu (metin çıktısı anlık görüntü); web KDS.
- **Bağımlılık:** POS-1 (POS-2 ile opsiyonlar fişe yazılır, POS-4 ile iptal fişi).
- **Kardo'dan iyi:** KDS'de hazırlama süresi ölçülür ve ürün raporuna
  "ortalama hazırlama süresi" eklenir; yazıcı düşünce iş başka yazıcıya
  yönlendirilebilir.

- **Kardo karşılaştırması ekleri:**
  - *Kapsam:* `PosPrinter`: tür **yazıcı / KDS**, tip termal/etiket/nokta
    vuruşlu, bağlantı Ethernet (IP:port) / USB (ad) / kasa ajanı, satır 42/48,
    varsayılan; **ürün ve kategori başına çoklu yazıcı** (kategori kalıtımı);
    KDS'e menü bileşeni ayrı kart; **marş (kurs)**: kalem marşa ayrılır,
    "marşı gönder" komutu. **Fiş şablonu tasarımcısı** (adisyon, mutfak,
    rapor/Z; blok aç/kapa, sıra, hizalama, kalın, boyut, ayraç; canlı ön
    izleme; kaydedilmemiş değişiklik uyarısı; işletme bilgisi ve vergi no
    kendiliğinden dolar; mutfak şablonunda istasyon seçimi). Yazdırma
    kuralları tek tablo: olay (sipariş, iptal/iade, masa taşıma, birleşme,
    kapanış, paket onayı) × hedef × kanal; Kardo'nun 14 anahtarı bu tablonun
    hazır satırları; "hızlı satışta mutfağa gönder" dahil. **Numaratör
    ekranı** (`/numarator/:anahtar`: Sırada/Hazırlanıyor/Hazır, hazır kalma
    süresi, tema, ses, gizli bağlantı yenileme, son bağlantı) ve **sipariş zil
    numarası**. **Müşteri ekranı** (`/satis/musteri-ekrani`: canlı adisyon,
    boşta slayt). **Etiket yazdırma** (ürün etiketi, barkod etiketi A4 ve
    60×40 mm PDF). **Para çekmecesi** (ödeme yöntemi bayrağıyla ya da elle,
    `POS_CASH_DRAWER`; her açılış kayıtlı, satışsız açılış raporlu). **Tartı**
    (`SCALE_DRIVER=fake`, kg ürününde ağırlık okunur). Yazıcı sağlığı, deneme
    çıktısı, yedek yazıcıya aktarma.
  - *Kabul:* iki yazıcıya bağlı ürün iki fişe çıkar, bir kez; 2. marş
    gönderilmeden mutfak fişinde görünmez; numaratör KDS "hazır" deyince 2 sn
    içinde numarayı Hazır'a taşır ve süre dolunca düşürür; satışsız çekmece
    açılışı X/Z'de ayrı satır; şablon değişikliği ön izlemede ve sahte
    sürücünün çıktısında aynı.
  - *Test:* e2e `pos-kitchen` (çoklu yazıcı, marş, bileşen kartı),
    `pos-board` (numaratör), `pos-drawer-kick`; birim şablon işleyici
    (anlık görüntü, 42/48 sütun), birim yazdırma kural tablosu; web şablon
    tasarımcısı, KDS.
- **Kardo'dan iyi (somut):** Kardo'da KDS kaydının hiçbir ayarı yok
  (`KK 10:13`); bizde istasyon, hazırlık hedefi, gecikme rengi, toplu hazır,
  expo; 14 dağınık anahtar yerine tek kural tablosu; satışsız çekmece
  açılışı raporlu.

- **`K pos/10` ekleri (POS-6):** marş komutları `ASSIGN_COURSE`,
  `FIRE_COURSE`, `SKIP_COURSE`; terminale **garson çağrısı / masa zili**
  bildirimi (sesli, rol ayarına göre); yazdırma köprüsü terminali (kasa
  ajanı) üzerinden basım. *Kabul:* atlanan marşın kalemleri bir sonraki
  ateşlemeyle gider. *Test:* e2e `pos-kitchen` marş komutları.

- **REA ve kod incelemesi ekleri (`K pos/13`, `K pos/14`):**
  - *Kapsam:* **Yazdırma kuyruğu** (KP-108; doğrulandı: `K pos/14:91`):
    Kardo'da sunucu iş kuyruğu + cihaz grubu (`JoinDevice`), açılışta ve
    yeniden bağlanmada bekleyen işleri çekme, işi yerel ana uygulamaya
    verip onaylama, onay başarısızsa 3 sn sonra bir kez yeniden deneme; ana
    uygulama yoksa iş beklemede (`K pos/13:34-39`). Bizde aynı model
    (`PosPrintJob`, cihaz = kasa ajanı ya da yazdırma köprüsü terminali)
    şu farkla: **onay fiziksel baskıdan sonra** ana uygulamadan gelir
    (`basıldı` / `hata` + hata kodu); Kardo işi ana uygulamaya verir vermez
    onaylıyor, yazıcı hatası kayboluyor (`K pos/14:98`). Sunucu artan
    beklemeyle yeniden dener, yedek yazıcıya aktarılabilir; terminalde iş
    durumu (bekliyor / basıldı / hata) ve yazıcı hatası görünür; yazdırma
    köprüsü yoksa terminal uyarır (`K pos/13:85-87`). **Marş** (KP-101):
    ateşlemede marş numarası her zaman açık gider (boşsa çift dokunuşta iki
    marş ateşlenmesin); "atla" Kardo'da geri alınamaz ve fiyat adisyonda
    kalır (`K pos/14:45-46`) — bizde kısa süreli geri alma; ödeme ve
    kapatma öncesi bekleyen marş sorusu (gönder / atla / iptal / vazgeç)
    POS-5 kabulüne bağlı. **KDS sağlamlığı** (KP-112): sinyal 8 sn'den
    eskiyse kopuk say, kopukken 6 sn'de bir tam yeniden çek, geri gelince
    gelen siparişleri silmeden birleştir, kalem bazında hazır kipi;
    aciliyet eşikleri Kardo'da 5/10 dk sabit, bizde istasyon başına hedef
    süre (`K pos/14:75`; `K kod/C:324-345`). **Müşteri ekranları** (KP-120):
    sipariş durum panosu (numaratör, KP-72 doğrulandı), boşta ve ödeme
    ekranı slaytları, ödeme QR'ı süreli (`K pos/13:50`). **Cihazlar**
    (KP-121): yazıcı başka şubeye/istasyona taşınabilir, istasyonlar hazır
    şablonla kurulur (`stations/seed_defaults`, `K pos/13:45`); fiş şablonu
    ön izleme ve şema (KP-73 doğrulandı, `K pos/13:46`). **Yazıcıya serbest
    mesaj** (KP-124): en çok 200 karakter, etiket yazıcısına değil,
    `POS_SELL` ile. **Cihaz köprüsü** (KP-109): zil, tartı, barkod, çekmece
    ve yazdırma tek arayüzün arkasında (kasa ajanı / yerel kabuk), komutlar
    tipli; Kardo'da komut tarayıcıda çözülmüyor (`K pos/14:70`).
  - *Kabul:* sahte yazdırma sürücüsü `hata` dönünce iş "hata" olur,
    terminalde hata kodu görünür ve iş yeniden denenir; köprü çevrimdışıyken
    gelen iş "bekliyor" kalır, köprü bağlanınca sırayla basılır ve hiçbiri
    iki kez basılmaz; köprüsü olmayan terminal yazdırma isteğinde uyarı
    gösterir; marş numarası boş ateşleme isteği `400`; KDS 8 sn sinyalsiz
    kalınca "bağlantı yok" gösterir, yoklamaya düşer, yeniden bağlanınca
    hiçbir sipariş kaybolmaz; 201 karakterlik yazıcı mesajı `400`.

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

- **Kardo karşılaştırması ekleri:**
  - *Kapsam:* **kanal fiyat listesi** (`PosChannelPrice`: salon, paket,
    gel-al, her platform; varsayılandan kalıtım; opsiyon ve slot fiyatı da);
    Kardo'nun tek "paket servis fiyatı" bunun özel hâli. Ayarlar: telefondan
    sipariş, kurye atama; personel pozisyonu Kurye; adres defteri (müşteri +
    çoklu adres, XLSX içe/dışa); "paket çıktısı onaylanınca" yazdırma kuralı
    (POS-6 tablosu). Platform sürücüsü listesi: Yemeksepeti, Getir, Trendyol
    Yemek, Migros Yemek; kurye platformu (MaxiJett benzeri) arayüzde yer
    tutucu. **QR masadan sipariş ve garson çağırma** ayrı kanal olarak
    (`QR_ORDER` kanalı, ayrı modül; menü yayını katalogdan, sipariş adisyona
    "onay bekliyor" kalemi olarak düşer).
  - *Kabul:* aynı ürün salonda 100 ₺, pakette 110 ₺, Getir'de 120 ₺ satılır
    ve raporda kanal kırılımı doğru; kanalın fiyatı yoksa varsayılan gelir;
    QR'dan gelen sipariş garson onaylamadan mutfağa gitmez; garson çağrısı
    masanın terminallerine bildirim olur.
  - *Test:* e2e `pos-channel-price`, `pos-qr-order` (sahte istemci),
    `pos-delivery` genişler (adres defteri XLSX).
- **Kardo'dan iyi (somut):** kanal başına fiyat (Kardo'da tek alan); platform
  ve kendi paket siparişleri tek panoda; arayan numara → müşteri kartı.
  Kiosk siparişi (KP-82) bu planın dışında, POS-10 sonrası aday.

- **`K pos/10` ekleri (POS-7):** kurye durumları (çağrıldı, yolda, ulaştı,
  teslim edildi, teslim başarısız) zaman damgalı; **ileri tarihli sipariş**
  (teslim saati, saatinde mutfağa düşer); teslimat notları (kapı no, zili
  çalma, çatal-kaşık istemiyor, kapıya as) hazır seçenek; platform başına
  iptal sebepleri sürücüden; müşteri aramada müşteri tipi. *Kabul:* 19:30
  teslimli sipariş 19:00'dan önce KDS'e düşmez; platform iptali sebebiyle
  raporlanır. *Test:* e2e `pos-delivery` (ileri tarih, kurye durumları).

- **REA ve kod incelemesi ekleri (`K pos/13`, `K pos/14`):**
  - *Kapsam:* **Platform ve kurye listesi** (KP-114, karşılaştırma hedefi):
    Getir, Yemeksepeti (eski API ve Delivery Hero API), Trendyol, Migros
    Yemek, Fuudy, kendi mobil uygulama siparişi; dış kurye Hesap Kurye ve
    MaxiJett (`K pos/13:54`, `K pos/13:91`; `K kod/D:14, 63`). Sürücü
    arayüzü platform başına adaptör; ilk sahte sürücü bu listenin hepsini
    taklit edebilir. **Durum makinesi sunucuda** (KP-113): terminal yalnız
    sunucunun döndüğü `nextActions[]` fiillerinden birini gönderir (onayla,
    hazır, kurye çağır, teslim et, teslim edildi, reddet, iptal); 5
    normalize grup (bekleyen, hazırlanıyor, yolda, tamamlanan, iptal) +
    ileri tarihli; adım seti platforma ve kurye türüne göre sunucuda
    (`K pos/14:76-78`; `K kod/D:16-31`). **Red (onaydan önce) ve iptal
    (sonra) ayrı fiil** her platformda (Kardo'da yalnız Migros,
    `K kod/D:59`); iptal sebepleri platformdan, kendi kanalda liste + metin.
    **Onayda hazırlama süresi** seçilir (10/15/20/30 dk; Kardo yalnız dış
    kuryede soruyor, MaxiJett 5–60 dk, `K pos/14:79`). **Ödeme kanalı
    normalize**: çevrimiçi ödendi / kapıda nakit / kapıda kart (Kardo ham
    platform metni gösteriyor, `K pos/14:80`). Saat dilimi dönüşümü sunucuda
    (Kardo istemcide "+3 saat" yamalıyor, `K kod/D:38, 61`). **Platform
    aç/kapa anahtarı** şube başına, panonun üstünde (`K kod/D:52`).
    **Acil sipariş**: bekleyen, ileri tarihli olmayan, eşik (Kardo 10 dk
    sabit) aşan sipariş kırmızı ve sesli, eşik ayarlı (`K kod/D:49`).
    (doğrulandı: pos/14) arayan numara müşteri aramasını doldurur
    (`K pos/14:81`). Kurye çekmecesinde kurye başına aktif ve günlük paket
    sayısı (`K kod/D:63`).
  - *Kabul:* terminal `nextActions` dışında fiil gönderirse `409`; onay
    öncesi red ve onay sonrası iptal ayrı olay ve raporda ayrı; platform
    siparişi onaylanırken hazırlama süresi seçilmeden onaylanmaz (ayar);
    ödeme kanalı her siparişte üç değerden biri ve kasa kapanışında ayrı
    satır; ileri tarihli sipariş acil sayılmaz; eşik 10 dk iken 11. dakikada
    bekleyen sipariş acil işaretlenir (saat sahte).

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

- **Kardo karşılaştırması ekleri:**
  - *Kapsam:* kör sayımda **kupür girişi** (0,05–200 ₺ ve açılış tutarı),
    beyan nakit/kart/mobil, kasadan gider satırları (47. aşama gider
    kaydına), fark nedeni zorunlu; kapanışı onaylama/düzenleme/silme ayrı
    yetkiler (47. aşamanın kapanış yetkileri yeniden kullanılır, yoksa
    eklenir); **kasa oturumu zaman çizelgesi** (açılış, ara çekim, giriş/çıkış,
    satışsız çekmece açılışları, X, Z) Kardo'nun "kasa açma geçmişi"ni
    karşılar; `POS_REPORTS_VIEW` (POS ekranında X raporu); gün sonu
    kontrolüne "tutarı tutmayan adisyon" ve "entegrasyonsuz kapatılan ödeme"
    satırları; rapor ayarı "ortalamadan cari ve ikramı hariç tut".
  - *Kabul:* kupür adetlerinden toplam doğru hesaplanır ve kasiyer beklenen
    tutarı sayımı kaydetmeden görmez; fark nedeni boşken kapanış
    `422 REASON_REQUIRED`; onaylanan kapanış yalnız yetkiliyle ve gerekçeyle
    yeniden açılır; zaman çizelgesi her hareketi sırasıyla gösterir.
  - *Test:* e2e `pos-drawer` (kupür, zaman çizelgesi), `pos-day-end`
    (kontrol satırları, yeniden açma).
- **Kardo'dan iyi (somut):** Kardo'da kör sayım yok (`K pos/08:27`); vardiya
  ve kasiyer bazlı oturum; kapanış POS verisiyle kendiliğinden dolar.

- **`K pos/10` ekleri (POS-8):** satış ekranında kasa başlatma (açılış
  tutarı) ve gider girişi ekranları; X/Z fişi POS-6 rapor şablonuyla.
  *Kabul:* kasası başlatılmamış terminalde nakit ödeme yerine "kasayı başlat"
  açılır.

- **REA ve kod incelemesi ekleri (`K pos/13`, `K pos/14`):**
  - *Kapsam:* **Kasa** (KP-117; doğrulandı: `K pos/13:48, 64`): kapanışta
    **banka başına kart tutarı** satırları (`register_closing_banks`,
    `K kod/B:155-156`), açılış kayıtları (KP-78), kapanış özeti, ödeme
    işlemleri dışa aktarımı. Kardo'nun POS formunda küpür yalnız 1–200 ₺,
    beklenen–sayılan farkı yok, açık masa engellemiyor (doğrulandı:
    `K pos/14:90`) → bizde **500 ₺ ve bozuk paralar** dahil küpür, açılış
    tutarı tutar alanı (Kardo adet alanına tutar yazdırıyor,
    `K kod/B:155`), açık masa varken kapanış en az onaylı adım. **Gider**
    silme ve düzeltme onaylı ve kayıtlı, tutar > 0 ve açıklama zorunlu
    (Kardo'da silme onaysız, `K kod/B:160`). **Tutar uyuşmazlığı denetimi**
    (KP-116): Kardo `receipts/amount_mismatches` ve şubeler arası
    `reports/network_amount_mismatches` ile sonradan raporluyor
    (`K pos/13:47`); bizde gün sonu kontrolünde "tutarı tutmayan adisyon"
    satırı (POS satışında boş olmalı; dış kasa satışları için dolu olabilir)
    ve zincir görünümünde şube başına sayaç. Günlük adisyon raporu/özeti
    (`daily_report`, `daily_summary`) X raporunun karşılığı. **Raporlar**
    (KP-115): Kardo'nun ikram, kuver, iptal edilen ürün, fiyat değişikliği,
    masa özeti, personel satış, saatlik satış, kanal kırılımı ve zayi
    raporları (`K pos/13:52`) bizde 38. aşama raporları + POS-4 işlem
    günlüğü; eksik olan **kuver raporu** (kişi sayısı, kişi başı servis
    ücreti toplamı) ve **zayi özeti** (ürün/sebep, liste değeri) eklenir.
    **Gün sınırı görünür:** Kardo'da 05:00 sunucuda gizli
    (`K pos/14:83`); bizde iş günü başlangıcı ayarı rapor başlığında yazılı.
    POS ekranındaki rapor (Kardo 10 kart, yalnız tarih süzgeci,
    `K kod/D:89-92`) bizde X raporu + personel/kasa süzgeci.
  - *Kabul:* banka satırlı kapanışta kart toplamı banka satırlarının
    toplamıdır; 500 ₺ ve 0,50 ₺ küpür girilebilir; açık adisyon varken
    kapanış yetkili onayı ister; gider silme olay kaydı bırakır; kuver
    raporu kişi sayısı × kişi başı ücretle ve satışla tutarlı; zayi özeti
    POS-4 zayi olaylarıyla aynı toplam; rapor başlığında iş günü aralığı
    (ör. 05:00–04:59) yazılı.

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

- **Kardo karşılaştırması ekleri:**
  - *Kapsam:* `PosFiscalDevice` alanları: marka (Ingenico, Pavo, inPos,
    Beko, Hugin, PayGo, Beko Cloud; Pay.nl AB pazarı, kapsam dışı), model,
    seri, **sicil no**, bağlantı (Ethernet IP:port / USB kasa ajanı
    üzerinden / üretici bulutu), protokol (GMP-3 / TSM), **yönetici PIN**
    (şifreli saklanır, ekranda gösterilmez); entegrasyon tipi şube ya da
    terminal profili düzeyinde. **KDV grubu → ÖKC departman sırası** eşlemesi
    (`PosTaxGroup.fiscalDepartment`). **Entegrasyonsuz kapatma**: yöntem
    bayrağı + yetki + zorunlu neden; her kullanım raporlanır, eşik üstünde
    yöneticiye uyarı; sonradan "ÖKC'ye eşle" kuyruğu. **Terminal sağlık
    paneli** (Kardo "POS cihazı kontrol et"): son görülme, son işlem, sürüm,
    kâğıt/bağlantı hatası. Ödeme kaynağı TSM.
  - *Kabul:* sahte ÖKC yanıt vermezken bayrağı kapalı yöntemle kapatma
    `503 FISCAL_UNAVAILABLE`, bayraklı yöntemle neden girilerek kapanır ve
    gün sonunda "eşlenmemiş" listesinde çıkar; departmanı eşlenmemiş KDV
    grubuyla satış ÖKC'ye gönderilmez ve anlaşılır hata verir.
  - *Test:* e2e `pos-fiscal-fake` genişler (entegrasyonsuz kapatma, eşleme
    kuyruğu, departman eşlemesi), `pos-device-health`.
- **Kardo'dan iyi (somut):** entegrasyonsuz kapatma Kardo'da varsayılan açık
  ve izlenmiyor (`KK 02:185`); bizde gerekçeli, raporlu, sonradan eşlenir.

- **`K pos/10` ekleri (POS-9):** ÖKC'ye gönderilmiş adisyonu "iptal et ve
  düzenle" akışı (ÖKC'ye iptal isteği, yanıt gelince kilit kalkar); "cihaz
  işlem yapıyor" ara durumu (bu sürede her komut `423`); TSM'ye gönder/kaldır
  (TSM protokolünde); ÖKC fişi kontrolü ve fiş iptali; cihaza komut olayı
  SSE'de. *Kabul:* sahte ÖKC "işlemde" iken gelen kalem komutu reddedilir,
  iptal onayı gelince adisyon düzenlenebilir. *Test:* e2e `pos-fiscal-fake`
  iptal-düzenle akışı.

- **REA ve kod incelemesi ekleri (`K pos/13`, `K pos/14`):**
  - *Kapsam:* **Fatura müşterisi** (KP-107): Kardo yalnız Pavo cihazı varken
    soruyor, VKN/TCKN sağlama denetimi yok (`K pos/14:59`); bizde e-Arşiv /
    e-Fatura için her zaman, **TCKN 11 hane algoritması ve VKN 10 hane
    sağlaması**, VKN ile kayıtlı müşteriyi bulma (Kardo en az 10 hane,
    `K kod/B:116`), vergi dairesi listesi sürümlü tabloda. **KDV** ürün
    kartından / KDV grubundan (doğrulandı: `PosTaxGroup`; Kardo ÖKC fişinde
    %1/%10/%20 elle seçtiriyor, yoksa %10, `K pos/14:60`). **TSM**: Kardo'da
    gönderme ve masa kilidi var, geri çekme ve fiş kontrolü uçları tanımlı
    ama arayüzde yok (`K pos/14:61`); bizde ikisi de arayüzde (yukarıdaki `K pos/10`
    "iptal et ve düzenle" akışı); TSM yapılandırması panelde ayrı kaynak
    (`restaurant_tsm_configs`, `K pos/13:53`; §11 TSM satırı netleşti).
    **Cihaz komutları** tipli ve kayıtlı (Kardo `pos_device_command`
    zarfını tarayıcıda çözmüyor, tür listesi bilinmiyor, `K pos/14:70`,
    `K pos/14:122`). **Bağlantı göstergesi** (KP-125): servis ve ÖKC/kart
    cihazı kalp atışı (Kardo 6 sn), internet; aynı anda tek uyarı, öncelik
    internet > servis > cihaz (`K kod/C:105-108`) → terminal sağlık paneli
    (KP-79) ile aynı veri. Platform siparişi için ÖKC fişi kalem başına KDV
    önerisiyle (`K kod/B:126`) POS-7 ile.
  - *Kabul:* geçersiz TCKN/VKN `422 TAX_ID_INVALID` (terminal ve panel);
    VKN ile aranan kayıtlı müşteri formu doldurur; KDV grubu eşlenmemiş
    ürün ÖKC'ye gitmez (var olan kabul); TSM'ye gönderilmiş adisyon
    arayüzden geri çekilir ve kilit kalkar (sahte sürücü); ÖKC cihazı 6 sn
    kalp atışı göndermezse terminal "cihaz bağlı değil" gösterir.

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
  kalem çift yazılmaz; uzaktan onay şube ayarındaki süre (varsayılan 5 dk)
  içinde gelmezse SMS yedeği gider, zaman aşımı politikasına göre istek
  düşer ya da bekler ve yerinde onaya geçilebilir; onay veren ve yöntem
  rapora girer.
- **Testler:** e2e `pos-approval-remote` (push sürücüsü bellekte),
  `pos-offline-replay` (aynı kuyruğun iki kez gönderimi); web kuyruk birim
  testleri (fake IndexedDB); mobil onay ekranı.
- **Bağımlılık:** POS-4, POS-5; mobil kısmı 53. paket.
- **Kardo'dan iyi:** Kardo POS bir WebView kabuğu; bizde çevrimdışı satış,
  çatışma ekranı ve onayın kim/nasıl verildiği kayıtlı.
- **Durum (POS-10a, `pos/10a-cevrimdisi-kuyruk`):** çevrimdışı kısmı öne
  alındı ve ikiye bölündü. POS-10a: kalıcı kuyruk (IndexedDB), toplu yeniden
  oynatma (`POST /pos/replay`), istemci kimlikli adisyon/masa açma, üç durumlu
  gösterge ve sayaç, çakışma ekranı, kesikken açılış, çevrimdışı PIN, deneme
  kipi ve eşitleme raporu, işletme ayarı `offline`. POS-10b: kesikken nakit
  ödeme, kasa/gün sonu uzlaşması, yazdırma kuyruğu sözleşmesi, raporda
  işaret. Kabul ölçütü (30 dk kesinti, çift kalem yok) Playwright e ile
  denenir. Plan–çizelge çelişkisi: kesikken yalnız nakit alınır; kart,
  terminal, yemek kartı, cari, sadakat, ödeme silme ve iade kapalıdır.
  Ayrıntı: `docs/pos-cevrimdisi.md`. Uzaktan onay ve el terminali POS-10'da
  kalır.
- **Durum (POS-10b, `pos/10b-cevrimdisi-odeme`):** kesikken nakit ödeme ve
  kapama (para üstü cihazda, "Kapandı (kuyrukta)", kısmi nakit), ayarla kart
  "sonra eşle" ve panelde eşleme, her ödemede `clientOpId` ve yeniden
  göndermeden önce `GET /pos/ops/:clientOpId` (çift tahsilat yok), ödeme
  çakışma ekranı ve kasa farkı kaydı (`pos_cash_diffs`; ödeme asla
  atılmaz), cihaz kuyruğu özeti ve kasa kapanışı / POS-8 gün sonu
  uyarıları, kalıcı yazdırma kuyruğu sözleşmesi (bağlantı panelinde
  durum, sahte yazıcı), eşitlemede mutfağa gönderme ayarı (`AUTO`/`ASK`),
  raporlarda "Çevrimdışı" işareti ve süzgeci, panelde çevrimdışı ayar
  kartı. Göç `20270301001150_pos_10b_cevrimdisi_odeme`. Ayrıntı:
  `docs/pos-cevrimdisi.md` §14–§20.

- **Kardo karşılaştırması ekleri:**
  - *Kapsam:* uzaktan onay kanalları: yönetici uygulamasına push (53. paket),
    **onay cihazı olarak seçilen terminal** (Kardo "POS cihazına push") ve
    **SMS yedeği** (karar gelmezse N dk sonra, 1–120, varsayılan 5; tek
    kullanımlık imzalı bağlantı, var olan `phone/sms.ts`). Onaycılar kişi ve
    rol olarak seçilir. Talep durumları: Bekliyor, Onaylandı, Reddedildi,
    Geri çekildi, İptal edildi, Uygulandı, Uygulanamadı, Süresi doldu.
    Onaydan sonra adisyon sürümü değişmişse ya da ÖKC'ye kilitliyse işlem
    uygulanmaz ("Uygulanamadı" + neden). Zaman aşımı politikası ayarlı
    (otomatik ret ya da beklet). Panelde **Onay talepleri** sayfası (süzgeç:
    durum, işlem, talep eden, tarih; bekleyeni panelden karar verme). Talepte
    **bağlam kartı** (adisyon özeti, personelin bugünkü iptal/ikram sayısı,
    şüpheli işlem işareti). Garson ekranında bekleyen talep rozeti; karar
    gelince kalem anında güncellenir; yerinde PIN ile geçiş aynı
    `PosApproval` kaydına yazılır. POS arayüz dili (Türkçe, İngilizce;
    katalogdaki çok dilli adlar kullanılır).
  - *Kabul:* eşik üstü ikram talebi push'a gider, 5 dk içinde karar yoksa SMS
    (bellek sürücüsü) gönderilir; SMS bağlantısı ikinci kez kullanılamaz;
    onay gelmeden adisyona kalem eklenirse onay "Uygulanamadı" olur;
    çevrimdışıyken onay gerektiren işlem yalnız yerinde PIN ile yapılır.
  - *Test:* e2e `pos-approval-remote` genişler (SMS yedeği, sürüm değişimi,
    ÖKC kilidi, süre aşımı politikası); web onay talepleri sayfası.
- **Kardo'dan iyi (somut):** Kardo'da çevrimdışı kip yok (`K pos/09:18`),
  bizde 30 dk çevrimdışı satış; onay bağlam kartı ve yerinde/uzaktan onayın
  tek kayıtta birleşmesi.

- **`K pos/10` ekleri (POS-10):** PIN ekranında süreli QR ile giriş
  (telefondaki uygulamadan; mesai başlatmayla birleşik), son kullanıcılar
  listesi; POS alt menüsünde Görevler ve QR mesai (var olan görev ve mesai
  modüllerine bağlantı, yeni ekran değil); sürüm güncelleme uyarısı (servis
  çalışanı yeni sürüm bulunca "yenile" bandı, açık adisyon kaybetmeden).
  Kardo'da bağlantı göstergesi var ama çevrimdışı satış yok (`K pos/10:79`):
  fark korunur. *Kabul:* QR süresi dolunca kod yenilenir, eski kodla giriş
  `401`. *Test:* e2e `pos-terminal` QR girişi.

- **REA ve kod incelemesi ekleri (`K pos/13`, `K pos/14`):**
  - *Kapsam:* **Uzaktan onay** (KP-98/99; doğrulandı: `pos_action_requests`,
    `pos_approval_settings`, `K pos/13:44`). Kardo talep durumları bekliyor,
    onaylandı, reddedildi, geri çekildi, iptal, uygulandı, uygulanamadı;
    uygulanamama sebepleri hedef değişti / adisyon kapandı / uygulama hatası
    (`K kod/C:147-150`) — plandaki durumlarla aynı. Kardo'da **süre aşımı
    yok** (`K pos/14:39`; `K kod/C:183`): bizde her talepte `expiresAt`
    (şube ayarı), süresi dolan talep "Süresi doldu" olur ve uygulanmaz;
    **talep eden** bekleyen talebi terminalden **iptal eder** (Kardo'da
    geri çekme yalnız bekliyorken ve talep edenden, `K kod/C:156`). Karar
    yöneticinin telefonuna push (Kardo'da yok, `K pos/14:106`). Aynı olay
    iki kanaldan gelirse yan etki bir kez (Kardo `id:durum` tekilleştirme,
    `K kod/C:166`); sonuç bildirimi yalnız talep eden terminale; terminal
    panelinde kapsam "bu adisyon / taleplerim / tüm açık talepler"
    (`K kod/C:177-181`). **Çevrimdışı** (KP-110; doğrulandı: Kardo'da
    çevrimdışı satış kuyruğu bilinçli olarak yok, `K pos/14:92`; yerel ağ
    sunucusu kipi var, `K pos/14:62-65`): planın kuyruğu kalır; Kardo
    incelemesinin önerisiyle (`K pos/14:112`) **ödeme silme, iade, adisyon
    iptali ve uzaktan onay talebi kuyruğa girmez**; nakit ödeme ve sipariş
    girer, her komut `clientOpId` taşır. Yerel ağ sunucusu (kasa ajanı
    üzerinden LAN hub) POS-10 sonrası aday. **Oturum** (KP-111): personel
    oturumu sunucuda kısa ömürlü ve iptal edilebilir; çıkış ve otomatik
    kilit sunucuya bildirilir; `401` gelince terminal kilit ekranına döner;
    PIN deneme sınırı (POS-1'de var) — Kardo'da çıkış ve otomatik kilit
    yalnız tarayıcıyı temizliyor, oturum tarayıcı deposunda kalıyor
    (`K pos/14:74`). **Dil** (KP-128): Kardo 8 dil, yeni anahtarlar yalnız
    tr/en (`K pos/14:85`); bizde tr + en tam, diğerleri yok (yarım çeviri
    yok). **Görevler ve vardiya** (KP-129): görevde cevap zorunlu, fotoğraflı
    görev telefondan; vardiya salt okunur (`K kod/D:104-109`).
  - *Kabul:* süresi dolmuş talebe gelen onay `409 APPROVAL_EXPIRED` ve işlem
    uygulanmaz; talep eden iptal eder, başkası `403`; aynı karar olayı iki
    kez gelse adisyon bir kez yenilenir; çevrimdışıyken ödeme silme ve iade
    düğmeleri kapalı, kuyruğa yazılmaz; çıkış yapılan oturumun belirteciyle
    komut `401` ve terminal kilit ekranında.

## 5. İzlenebilirlik

Durum: (a) planda vardı ve doğru, (b) karşılaştırmada eksik çıktı, (c) planda
vardı ama ayrıntısı düzeltildi (§2.1). Kaynak atıf biçimi §0'da.

| KP | Özellik | Durum | Aşama | Kayıt kaynağı |
| --- | --- | --- | --- | --- |
| 01 | Masa planı, tasarımcı | c | POS-3 | K pos/02:6-13; KK 02:7-41 |
| 02 | Kuver | a | POS-3 | K pos/06:12; KK 08 (kuver raporu) |
| 03 | Masa geçmişi | a | POS-3 | KK 08:126-148 |
| 04 | Masasız (hızlı) satış | a | POS-1 | K pos/06:11 |
| 05 | Masa taşıma, birleştirme, ürün taşıma, personele atama | c | POS-4 | K pos/07:36-38; KK 04:61, 69 |
| 06 | Açık adisyon | a | POS-3 | KK 05:12-25 |
| 07 | Garson | a | POS-1, POS-3 | KK 05:27-42 |
| 08 | Cihaz | a | POS-1 | K pos/04:28; KK 03:6-25 |
| 09 | İş günü | a | POS-1 | KK 08:253-263 (05:00) |
| 10 | Kalem notu, ön tanımlı notlar | a | POS-2 | KK 02:222-237 |
| 11 | Adisyon kilidi, devralma, ÖKC kilidi | c | POS-3, POS-9, POS-10 | K pos/07:39; K pos/09:15; K pos/14:40-43 (doğrulandı) |
| 12 | Hesap bölme | a | POS-5 | görülemedi (K pos/09:5) |
| 13 | Kategori, ürün, KDV grubu, ürün tipi | c | POS-1b, POS-9 | K pos/01:22; KK 01:33-67; KK 05:109-125 |
| 14 | Opsiyon grupları | c | POS-2 | K pos/01:25; KK 01:90-100, 169-205 |
| 15 | Porsiyon | c | POS-2 | K pos/01:38 |
| 16 | Set menü, slotlar | c | POS-2, POS-6 | K pos/01:28; KK 01:124-158 |
| 17 | Menü ürünü detayı | a | POS-2 | KK 01:75-115 |
| 18 | Opsiyon raporları | a | POS-2 | KK 08:150-188 |
| 19 | Fiyat değişikliği, sebep zorunlu | c | POS-1, POS-4 | K pos/06:29; KK 08:199-207 |
| 20 | İkram | c | POS-4 | K pos/07:26; K pos/06:29 |
| 21 | Kalem silme, zayi | c | POS-4 | K pos/07:27-31; KK 05:56-76 |
| 22 | Adisyon iptali | c | POS-4 | K pos/07:8 |
| 23 | İade | a | POS-5 | K pos/05:20 (iptal/iade yazdır); APK |
| 24 | İndirim türleri, izinli oranlar | c | POS-4 | K pos/03:5-6 |
| 25 | Servis ücreti (sabit/yüzde/kişi başı = kuver), bahşiş (Kardo'da yok) | c | POS-4, POS-5 | K pos/06:32; KK 09:137; K pos/13:52; K pos/14:97 |
| 26 | Ödeme tipleri, POS ödeme tipi | c | POS-1b, POS-5 | K pos/04:6-10; KK 02:176-186 |
| 27 | Parçalı ödeme | a | POS-5 | görülemedi (K pos/04:32) |
| 28 | Kart ayrıntısı, banka | a | POS-5 | KK 05:78-94 |
| 29 | Bekleyen/başarısız/silinen ödeme | a | POS-5 | KK 05:78-94 |
| 30 | Ödeme yöntemi ↔ kasa kapanışı | a | POS-1 | KK ESL:87 |
| 31 | Sadakat ödülü | a | POS-5 | KK 09:27-31 |
| 32 | Kanal, satış türü | c | POS-7 | KK 05:27-42; KK 08:118-124 |
| 33 | Paket, kurye, adres defteri | c | POS-7 | K pos/06:20; K pos/08:23; KK 02:196-218 |
| 34 | Platform siparişleri | c | POS-7 | KK 09:179; KK 08:36 |
| 35 | Mutfağa gönderim | a | POS-6 | KK 05:56-76 |
| 36 | Yazıcı, KDS, marş | c | POS-6 | K pos/05:7-11, 31-32; KK 03:38-48 |
| 37 | Z / rapor fişi | c | POS-8, POS-9 | KK 03:90-95 |
| 38 | Kasa kapanışı, kupür, yetkiler | c | POS-8 | K pos/08:15-17; KK 05:200-216; K pos/14:90 (POS'ta küpür 1–200) |
| 39 | Açık adisyon kontrolü | a | POS-8 | KK 05:234 |
| 40 | ÖKC marka/bağlantı, entegrasyonsuz kapatma | c | POS-9 | K pos/04:17-22; KK 09:178 |
| 41 | e-Belge, e-Adisyon | c | POS-9 | KK 09:180; KK 06:242-254 |
| 42 | Uzaktan onay (7 işlem, eşik, push, SMS) | c | POS-4, POS-10 | K pos/07:6-19; KK 03:134-169; KK 09:142-156; K pos/13:44, K pos/14:33-39 (doğrulandı) |
| 43 | Şüpheli işlem | a | POS-4 | KK ESL:281 |
| 44 | Çevrimdışı (Kardo'da yok) | c | POS-10 | K pos/09:18 |
| 45 | Web kabuğu, müşteri ekranı | c | POS-1, POS-6 | K pos/09:4, 9 |
| 46 | Şube fiyatı / şube geçersiz kılma | c | POS-1, POS-7 | K 00:25 |
| 47 | Menü yayın adımı | b | POS-1 (bilinçli fark), POS-1b | K pos/01:9; KK 01:16 |
| 48 | Kategori ağacı, kategori tipi, POS'ta göster | b | POS-1b | KK 01:33-44 |
| 49 | Ürün görseli | b | POS-1b | K pos/01:17; KK 01:71 |
| 50 | Çok dilli ad, POS dili | b | POS-1b, POS-10 | K pos/06:8; KK 01:60 |
| 51 | Adet/Kg, tartı | b | POS-1b, POS-6 | K pos/01:22; K pos/06:24 |
| 52 | Ek barkodlar | b | POS-1b | K pos/01:16; KK 01:112-115 |
| 53 | Toplu fiyat, Excel | b | POS-1b | KK 01:246-262 |
| 54 | Paket/kanal fiyatı | b | POS-7 | K pos/01:22, 39; KK 01:63 |
| 55 | Dinamik (açık) fiyat | b | POS-4 | KK 01:70 |
| 56 | Ürün tükendi (POS'tan; ürün ve opsiyon) | b | POS-3 | K pos/07:35; K pos/10:28; K pos/13:49 (doğrulandı); K kod/D:96-101 |
| 57 | Masa renk zamanlayıcıları (taban son sipariş) | b | POS-3 | K pos/02:16; KK 02:46-60; K pos/13:49 (doğrulandı); K kod/A:145 |
| 58 | Çoklu adisyon | b | POS-3 | K pos/06:19 |
| 59 | Benim masalarım, masa kartında personel | b | POS-3 | K pos/06:12; KK 09:133 |
| 60 | Açılışta müşteri adı/sayısı | b | POS-3 | K pos/06:12 |
| 61 | Terminal akışı, otomatik kilit | b | POS-3 | K pos/06:11-17 |
| 62 | Kampanya, happy hour, süreli indirim | b | POS-4 (POS-4b) | K pos/03:7-9; KK 02:62-137; K pos/13:49 (doğrulandı) |
| 63 | Not/sebep zorunlulukları | b | POS-4 | K pos/06:29 |
| 64 | Personel puanı, ücretsiz içecek | b | POS-5 | K pos/03:10; KK 01:213-230 |
| 65 | Ödeme yöntemi bayrakları | b | POS-1b, POS-5, POS-6, POS-9 | K pos/04:9-14; KK 02:181-185 |
| 66 | Ödenmez ödeme | b | POS-5 | K pos/04:6; K pos/07:29 |
| 67 | POS'ta ödeme silme/düzenleme | b | POS-5 | K pos/07:28, 31 |
| 68 | Ödeme doğrulamasını kapat | b | POS-5 (bilinçli ret) | K pos/04:17 |
| 69 | Tutar hatalı adisyon | b | POS-5, POS-8 | K pos/08:12; KK 05:96-107; K pos/13:47, 67 (doğrulandı) |
| 70 | Panelden adisyon düzeltme | a | POS-5 | KK 05:27-42 |
| 71 | Müşteri ekranı, slayt | b | POS-6 | K pos/05:38; KK 03:100-114 |
| 72 | Numaratör, zil numarası | b | POS-6 | K pos/05:35; KK 10:24-51 |
| 73 | Fiş şablonu tasarımcısı | b | POS-6 | K pos/05:15; KK 10:57-93; K pos/13:46 (doğrulandı) |
| 74 | Yazdırma ayarları (14) | b | POS-6 | K pos/05:18-28 |
| 75 | Etiket yazdırma | b | POS-6 | KK 01:67, 264-269 |
| 76 | Para çekmecesi | b | POS-6, POS-8 | K pos/04:12; K pos/07:32 |
| 77 | POS'ta rapor görme yetkisi | b | POS-8 | K pos/07:33 |
| 78 | Kasa açma geçmişi | b | POS-8 | K 00:50; K pos/13:48, 64 (doğrulandı) |
| 79 | Terminal sağlık denetimi | b | POS-9 | K pos/06:24 |
| 80 | Ödeme kaynağı (TSM, QR) | b | POS-5, POS-9 | KK 05:87 |
| 81 | QR masadan sipariş, garson çağırma | b | POS-7 | K 00:48; KK 13:37-106 |
| 82 | Kiosk siparişi | b | kapsam dışı (POS-10 sonrası) | K pos/05:35 |
| 83 | Ortalamadan cari/ikram hariç | b | POS-8 | K pos/04:17 |
| 84 | Ürün rapor grupları | a | POS-1 (rapor kategorisi) | KK 01:276-282 |
| 85 | Terminal türleri, köprü terminal | b | POS-3, POS-6 | K pos/10:14-25 |
| 86 | QR ile giriş | b | POS-10 | K pos/10:7 |
| 87 | Toplu kalem girişi (Kardo kodda 2500, mesaj 25; bkz. 122) | b | POS-1b | K pos/10:58; K pos/14:96 |
| 88 | Kısmi, online, kapıda, QR ödeme | b | POS-5, POS-7 | K pos/10:33-42 |
| 89 | Kurye durumları, ileri tarihli sipariş, notlar | b | POS-7 | K pos/10:59-69 |
| 90 | ÖKC/TSM akışı | b | POS-9 | K pos/10:43-50 |
| 91 | Garson çağırma, Wi-Fi zili | b | POS-6, POS-7 | K pos/10:78 |
| 92 | POS'ta kasa başlatma, gider girişi | b | POS-8 | K pos/10:70-74 |
| 93 | POS'ta Görevler, QR Mesailer | b | POS-10 | K pos/10:8 |
| 94 | Sürüm güncelleme uyarısı | b | POS-10 | K pos/10:78 |
| 95 | POS'ta adisyon geçmişi | a | POS-1 | K pos/10:28 |
| 96 | Para sunucuda, kuruş; istemciden fiyat yok | a | POS-1 | K pos/14:28; K kod/A:150-151 |
| 97 | Taslak → onaylı; ödemeye geçiş şartı; kapatma kalan 0 | b | POS-4 (yapıldı), POS-5, POS-6 | K pos/14:29-32; K kod/A:15-26 |
| 98 | Onay kapısı sözleşmesi (düğme kipi, 202, sebep, yerinde PIN, geri alma kapı dışı, süre aşımı yok) | b | POS-4, POS-10 | K pos/14:33-39; K kod/C:123-183 |
| 99 | Onay ayarları ve talepleri API'si | a | POS-4, POS-10 | K pos/13:44 |
| 100 | Masa kilidi 4 sn kalp atışı, devralma, 423 sebebi | c | POS-3 (60 sn kira, bilinçli fark) | K pos/14:40-43; K kod/A:134-141 |
| 101 | Marş kuralları, bekleyen marş sorusu | b | POS-6, POS-5 | K pos/14:44-47; K kod/A:120-130 |
| 102 | Üç ödeme biçimi, 1/n 2–999 | b | POS-5 | K pos/14:48-50; K kod/B:26-38 |
| 103 | Para üstü kaydı, fazla ödeme, bahşiş (Kardo'da yok) | b | POS-5 | K pos/14:51-54, 97 |
| 104 | Bekleyen kart ödemesi 10/90 sn, QR sorgu | b | POS-5 | K pos/14:55-57; K kod/B:69-75 |
| 105 | Tek dokunuşla tam ödeme, F1–F12 | b | POS-5 (POS-1b nakitte var) | K pos/13:40; K kod/B:45-48 |
| 106 | İade = ödeme silme, yeniden açma, geçmiş süzgeci | b | POS-5 | K kod/B:77-83, 195-201 |
| 107 | Fatura müşterisi, VKN/TCKN, ÖKC KDV, TSM geri çekme | b | POS-9 | K pos/14:58-61; K pos/13:53 |
| 108 | Yazdırma sunucu kuyruğu, ack, yeniden deneme | b | POS-6 | K pos/13:34-39; K pos/14:91, 98 |
| 109 | Cihaz köprüsü (3 kabuk, zil, tartı, barkod) | b | POS-6, POS-9 | K pos/14:66-70; K kod/C:66-83 |
| 110 | Yerel ağ sunucusu kipi; çevrimdışı kuyruk yok | b | POS-10 | K pos/14:62-65, 92 |
| 111 | Yetki bayrakları tutarsız, korumasız rota, istemci oturumu | b | POS-1 (var), POS-5, POS-10 | K pos/14:71-74; K kod/C:185-257 |
| 112 | KDS sağlamlığı (8 sn, 6 sn, birleştirme, 5/10 dk) | b | POS-6 | K pos/14:75; K kod/C:300-351 |
| 113 | Paket durum makinesi, sonraki fiil, red/iptal, hazırlama süresi, ödeme kanalı | b | POS-7 | K pos/14:76-81; K kod/D:10-65 |
| 114 | Platform ve kurye listesi | c | POS-7 | K pos/13:54; K kod/D:14, 63 |
| 115 | Rapor API'si ve POS rapor ekranı | b | POS-4 (günlük), POS-8 | K pos/13:52; K pos/14:83; K kod/D:85-92 |
| 116 | Tutar uyuşmazlığı, günlük adisyon raporları | b | POS-5, POS-8 | K pos/13:47, 67 |
| 117 | Kasa API'si: banka satırı, açılış kaydı; küpür 1–200 | b | POS-8 | K pos/13:48; K pos/14:90; K kod/B:150-160 |
| 118 | Masa ve menü API'si (renk, zamanlı indirim, happy hour, kampanya, notlar, tükenen) | a | POS-2, POS-3, POS-4b | K pos/13:49 |
| 119 | Fire (zayi) kaydı ve raporu | a | POS-4 (yapıldı), POS-8 | K pos/13:51-52 |
| 120 | Müşteri ekranları (pano, slayt, QR) | b | POS-6 | K pos/13:50; K kod/C:364-368 |
| 121 | Cihaz/yazıcı/istasyon API'si, hazır istasyonlar | b | POS-6, POS-9 | K pos/13:45-46 |
| 122 | Toplu kalem sınırı 2500 (mesaj 25) | c | POS-1b | K pos/14:96; K kod/A:48 |
| 123 | Ürün günlük satış limiti | b | POS-3 | K kod/A:41 |
| 124 | Yazıcıya serbest mesaj | b | POS-6 | K kod/C:101-103 |
| 125 | Bağlantı/cihaz kalp atışı göstergesi | b | POS-9, POS-10 | K kod/C:105-108 |
| 126 | Sadakat ödeme kuralları | b | POS-5 | K kod/B:181-191 |
| 127 | Cari tahsilat yöntemleri | b | POS-5 | K kod/B:165-171 |
| 128 | POS arayüz dilleri | b | POS-10 | K pos/14:85; K kod/D:113 |
| 129 | POS'ta görevler, vardiya | b | POS-10 | K kod/D:104-109 |

Her aşama belgesi kendi satırlarını "var" yapar.

### 5.1 `kardo-kayitlari` eşleşme tablosundaki POS'a bağlı sayfalar

Kaynak: dal `kardo-kayitlari` (commit `4531f09`; `docs/kardo-kayitlari/`
altında 45 dosya; bu depoya kopyalanmadı, yalnız atıf yapılır),
`docs/kardo-kayitlari/site-semasi-eslesme.md` (KK ESL). Dosyanın sayımı:
231 sayfa satırı = 156 var / 17 kısmi / 57 eksik / 1 kapsam dışı; açık
satırlardan **64'ü POS'a bağlı (10 kısmi, 54 eksik)**, 10'u POS dışı (KK
ESL:497-503). Aşağıda POS'a bağlı 64 satırın her biri bir aşamaya ve
envanter maddesine bağlandı (satır numarası = KK ESL satırı).

| ESL | Kardo sayfası | Durum | KP | Aşama |
| --- | --- | --- | --- | --- |
| 32 | POS Onay Talepleri | eksik | 42 | POS-10 (ekran), POS-4 (kayıt) |
| 36 | Cari Hesap / Müşteriler | kısmi | 26, 33 | POS-5 (limit, negatif bakiye), POS-7 (adres) |
| 37 | POS müşterisi detayı | kısmi | 26 | POS-5 |
| 39 | Personel İndirimleri | eksik | 64 | POS-5 |
| 45 | Satış Ekranına Git | eksik | 45 | POS-1 (`/satis` aynı alan adında; var sayılabilir) |
| 54 | Menü Yönetimi (kategori ağacı) | eksik | 13, 48 | POS-1 (var), POS-1b (alt kategori) |
| 55 | Menü Yönetimi — POS görünümü | eksik | 48 | POS-1b (ızgara ön izleme) |
| 56 | Menü Yönetimi — arşiv dahil | eksik | 13 | POS-1 (arşiv var) |
| 57 | Kategori detayı | eksik | 48 | POS-1b |
| 58 | Ürün detayı | kısmi | 13, 49, 52 | POS-1b (görsel, ek barkod, fiyat geçmişi kartı) |
| 59 | Ürün detayı — menü ürünü | eksik | 16 | POS-2 |
| 60 | Toplu Fiyat Düzenle | eksik | 53 | POS-1b |
| 61 | Excel ile Toplu Fiyat | eksik | 53 | POS-1b |
| 62 | Barkod Etiketleri | eksik | 75 | POS-6 |
| 65 | Ürün Opsiyonları | eksik | 14 | POS-2 |
| 66 | Ürün Opsiyonları — sekme/arşiv | eksik | 14 | POS-2 |
| 67 | Ürün opsiyonu detayı | eksik | 14 | POS-2 |
| 68 | Menü Slotları | eksik | 16 | POS-2 |
| 69 | Menü Slotları — arşiv dahil | eksik | 16 | POS-2 |
| 70 | Menü slotu detayı | eksik | 16 | POS-2 |
| 76 | Bölümler / Masalar | eksik | 01 | POS-3 |
| 77 | Bölümler — arşiv dahil | eksik | 01 | POS-3 |
| 78 | Bölüm detayı (masalar) | eksik | 01 | POS-3 |
| 79 | Kroki tasarımcısı | eksik | 01 | POS-3 |
| 80 | Masa Renkleri | eksik | 57 | POS-3 |
| 81 | Kampanyalar | eksik | 62 | POS-4 (POS-4b) |
| 82 | Kampanya detayı (koşullar) | eksik | 62 | POS-4 (POS-4b) |
| 83 | Happy Hour | eksik | 62 | POS-4 (POS-4b) |
| 84 | Süreli İndirimler | eksik | 62 | POS-4 (POS-4b) |
| 85 | İndirim Türleri | eksik | 24 | POS-4 |
| 86 | İndirim Türleri — arşiv dahil | eksik | 24 | POS-4 |
| 87 | Ödeme Yöntemleri | kısmi | 26, 65 | POS-1 (var), POS-1b (bayraklar), POS-5 |
| 88 | Ödeme Yöntemleri — arşiv dahil | kısmi | 26 | POS-1 (arşiv var) |
| 89 | Paket Servis Adresleri | eksik | 33 | POS-7 |
| 90 | Ön Tanımlı Notlar | eksik | 10 | POS-2 |
| 91 | Ön Tanımlı Notlar — arşiv dahil | eksik | 10 | POS-2 |
| 97 | Tanımlı Cihazlar | eksik | 08 | POS-1 (terminal eşleme var), POS-9 (sağlık) |
| 98 | Yazıcılar | eksik | 36 | POS-6 |
| 99 | Yazıcılar — arşiv dahil | eksik | 36 | POS-6 |
| 100 | Numaratör Ekranları | eksik | 72 | POS-6 |
| 101 | Numaratör TV ekranı | eksik | 72 | POS-6 |
| 102 | Fiş Şablonları | eksik | 73 | POS-6 |
| 103 | Fiş Şablonu Editörü | eksik | 73 | POS-6 |
| 104 | Arka Ekran Slider | eksik | 71 | POS-6 |
| 110 | Menüler (QR Menü) | eksik | 81 | POS-7 (QR kanalı) |
| 112 | QR Ayarları | eksik | 81 | POS-7 |
| 113 | QR Raporları | eksik | 81 | POS-7 |
| 129 | Personel detayı › Hesap Ayarları (PIN, ücretsiz içecek) | kısmi | 64 | POS-1 (PIN var), POS-5 (ücretsiz içecek) |
| 154 | Personel Ürün Puanları | kısmi | 64 | POS-5 |
| 155 | Personel Ürün Puanları — kategori süzgeci | eksik | 64 | POS-5 |
| 163 | Adisyon Detayı (panelden ödeme, kapatma, kalem kaldırma) | kısmi | 70 | POS-5 |
| 169 | Ürün KDV Oranları (ÖKC sırası) | kısmi | 13 | POS-9 (`PosTaxGroup`) |
| 240 | Loyalty › Loyalty Ürünleri | eksik | 31 | POS-5 (ödül ürünü satış ekranında) |
| 267 | Seçim Grubu Satış Raporları | eksik | 18 | POS-2 |
| 268 | Ürün Opsiyonu Raporları | eksik | 18 | POS-2 |
| 269 | Menü Bileşeni Satış Raporları | eksik | 18 | POS-2 |
| 270 | Opsiyon Raporları | eksik | 18 | POS-2 |
| 283 | İkram ve Personel — Personel sekmesi | eksik | 64 | POS-5 |
| 285 | Puan ile Satışlar | eksik | 64 | POS-5 |
| 295 | İşletme Ayarları (~60 satış ekranı anahtarı) | kısmi | 61, 74 vd. | POS-3 (terminal profili), POS-4, POS-5, POS-6 |
| 296 | POS Onayları | eksik | 42 | POS-4 (kurallar), POS-10 (kanallar) |
| 314 | Adisyon Fişi düzenleyicisi | eksik | 73 | POS-6 |
| 315 | Mutfak Fişi düzenleyicisi | eksik | 73 | POS-6 |
| 317 | Numaratör TV ekranı | eksik | 72 | POS-6 |

Aşamaya göre dağılım (bir satır birden çok aşamaya düşebilir): POS-1/1b 12,
POS-2 13, POS-3 6, POS-4 9, POS-5 12, POS-6 12, POS-7 5, POS-9 2, POS-10 2.
Bazı satırlar iki aşamaya bölündüğü için toplam 64'ü aşar. POS-1 birleştikten sonra ESL'de
"var"a geçmesi gerekenler: 45, 56, 88; kısmiye geçmesi gerekenler: 54, 87,
97 (ESL'nin güncellenmesi o dalı yöneten kanalın işi).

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

1. POS-1 → POS-2 ve POS-3 (paralel olabilir; ikisi de yalnız POS-1'e bağlı);
   POS-1b (katalog ekleri, §9) POS-2 birleştikten sonra, küçük PR
2. POS-4 (POS-3'ten sonra; promosyon motoru büyürse POS-4b), POS-5 (POS-1'den sonra; kaleme göre bölme
   POS-3'ü ister)
3. POS-6 → POS-7
4. POS-8 → POS-9
5. POS-10 (53. paket birleştikten sonra mobil kısmıyla)

## 9. POS-1 ek işleri

POS-1 kodu (`origin/main`, #101) okunarak doğrulandı; aşağıdakiler kodda
gerçekten yok ya da eksik. Hepsi POS-1 kapsamına (katalog, ödeme yöntemi,
terminal, hızlı satış) giriyor.

| # | Eksik (kanıt) | Kardo | Nerede kapanır |
| --- | --- | --- | --- |
| 1 | `PosPaymentMethod`'da bayrak yok (yalnız `kind`, `name`, `closingLineId`; schema.prisma `PosPaymentMethod`) | KP-65 | **POS-1b** (alanlar + form + pakete iniş); davranış POS-5/6/9 |
| 2 | Ödeme türü `SalePaymentMethod` (CASH, CARD, MEAL_CARD, ONLINE, OTHER) ile sınırlı; ödenmez, sadakat, cari yok; yemek kartı sağlayıcısı yalnız serbest ad | KP-26, 66 | POS-5 (tür + sağlayıcı katmanı) |
| 3 | Ürün görseli alanı yok | KP-49 | POS-1b |
| 4 | Satış birimi yok; `quantity` Decimal(12,3) ama ekranda yalnız ±1 (`SaleScreen.tsx` adet düğmeleri) | KP-51 | POS-1b (birim + ondalık giriş); tartı POS-6 |
| 5 | Tek `barcode` alanı; ek barkod, iç barkod üretimi yok | KP-52 | POS-1b |
| 6 | `PosMenuCategory` düz; alt kategori ve "POS'ta göster" yok | KP-48 | POS-1b |
| 7 | Toplu fiyat/KDV düzenleme, Excel ile fiyat yok (yalnız "kasadan içe al") | KP-53 | POS-1b |
| 8 | İleri tarihli fiyat yok (`docs/pos-1.md` varsayımı) | KP-46 | POS-1b |
| 9 | Çok dilli ad yok | KP-50 | POS-1b (veri), POS-10 (arayüz dili) |
| 10 | Terminal türü/profili yok (`PosTerminal` yalnız `name`); hareketsizlik kilidi sabit 5 dk (`hooks.ts` `IDLE_LOCK_MS`) | KP-61 | POS-3 (terminal profilleri) |
| 11 | KDV oranı ürün başına sayı (`taxRateBp`); KDV grubu ve ÖKC departmanı yok | KP-13 | POS-9 (`PosTaxGroup`); POS-1b'de dokunulmaz |
| 12 | Parçalı ödeme yok (`tickets.service.ts` tutar = toplam şartı) | KP-27 | POS-5 (zaten planda) |
| 13 | `orderType` her zaman `TAKEAWAY` | KP-32 | POS-3 (salon), POS-7 (paket) — planda |
| 14 | Menü yayın adımı yok; değişiklik ETag ile hemen iner | KP-47 | **Bilinçli fark, iş yok.** Kardo'daki unutulan yayın sorunu bizde yok |

POS-1'de doğru olanlar (karşılaştırmada (a)): terminal eşleme kodu, kişisel
PIN ve 5 hatada kilit, şube fiyatı ve satışa kapalı, fiyat değişikliği kaydı
ve nedeni, barkod okutma, para üstü, clientOpId ve sürüm, iş günü.

**POS-1b** ayrı, küçük bir düzeltme PR'ıdır (`pos/01b-katalog-ekleri`):
yalnız 1, 3–9; POS-2 birleştikten sonra açılır (katalog dosyalarında
çakışmamak için). Kapsam, kabul ve test POS-1 bölümündeki "Kardo
karşılaştırması ekleri"nde.

### Kasa giriş ekranı tercihleri · Planlandı, uygulama ertelendi

27 Aralık 2026. İşletme yöneticisi kasa için üç giriş biçiminden birini seçebilecek.

- **Çalışan kartları.** Kişi adına dokunur ve kendi PIN’ini girer. Uzun adlar kartta okunur kalır.
- **Doğrudan PIN.** Personel adları listelenmeden kişisel PIN girilir.
- **PIN’siz hızlı giriş.** Varsayılan olarak kapalıdır. Açmadan önce “Bu kasaya erişen herkes görünen çalışan adına işlem yapabilir” uyarısı gösterilir. Yönetici erişimi, liste düzenleme ve işlem onayları bu seçenekle atlanamaz.

Çalışan kartına basılı tutunca **Bu kasadan kaldır** seçeneği açılır. Yönetici veya yetkilendirilmiş roldeki kişi kendi PIN’iyle doğrular. Kart yalnız o kasanın giriş listesinden ve son kullanıcılarından gizlenir. Personel kaydı, yetkileri, işlem geçmişi ve diğer kasalar korunur. Yetkili kişi gizlenen adı geri ekleyebilir. Bu işlem için klavye ile erişilebilen bir menü de sunulur.

Uygulama öncesinde son kartın gizlenmesi, çevrimdışı giriş, cihazın başka şubeye eşlenmesi, PIN’siz girişin rol sınırları ve işlemin kimin adına kaydedileceği netleştirilecek. Mevcut kasaların giriş biçimi kendiliğinden değişmeyecek.

## 10. POS-2 ek işleri

POS-2 başka bir ajanda kodlanıyor; dalı (`pos/02-secenekler`) bu karşılaştırma
yazılırken uzakta yoktu, bu yüzden kodla doğrulanamadı. Aşağıdakiler plandaki
POS-2 kapsamında eksik yazılmış Kardo ayrıntılarıdır. POS-2 ajanı her birini
kendi `docs/pos-2.md` belgesinde VAR/YOK olarak işaretlemeli; dalına
sığmayanlar **POS-2b** düzeltme PR'ına kalır.

| # | Madde | Kardo | Öneri |
| --- | --- | --- | --- |
| 1 | Grup seçim kipi tekli/çoklu (çokluda min/maks), gösterim adı (müşteriye soru) | KP-14 | POS-2 |
| 2 | Öğe başına reçete/stok bağı, "tüm öğelere uygula" | KP-14 | POS-2 (`saleKey` → `StockRecipeOption` ile) |
| 3 | Restoran geneli grup + ürüne özel opsiyon | KP-14 | POS-2 ya da POS-2b |
| 4 | "Opsiyonları adet boyunca dağıt", "eklemeden sonra seçimde kal" | KP-14 | POS-2b (terminal profili POS-3 ile) |
| 5 | Set menü slotu kategoriden otomatik, tekrar seçim, alternatif grup, slot aktif/pasif, kullanıldığı menüler | KP-16 | POS-2 |
| 6 | Menü ürününde KDV bileşenlerden ayrıştırma (karışık oran) | KP-16 | **POS-2** (ÖKC ve e-belge için şart; sonradan düzeltmesi pahalı) |
| 7 | Fişte menüyü tek satır yazdırma bayrağı, KDS'e bileşen kartı | KP-16 | veri POS-2b, davranış POS-6 |
| 8 | Porsiyon başına reçete katsayısı ve barkod | KP-15 | POS-2 |
| 9 | Opsiyon ve slot fiyatının kanala göre farklılaşması | KP-54 | POS-7 |
| 10 | Koşullu opsiyon ("A seçilirse B") | fark | POS-2b adayı |

## 11. Hâlâ doğrulanamayanlar ve planın varsayımı

| Konu | Neden görülemedi | Planın varsayımı |
| --- | --- | --- |
| Satış ekranının iç ekranları: masa planının POS görünümü, adisyon paneli, ürün ızgarası ve arama, kısayollar, ödeme ve hesap bölme, bahşiş girişi, indirim/ikram/iptal/zayi pencereleri, taşıma/birleştirme etkileşimi, paket listesi, kasa ve X/Z ekranları, cari ve tükenen ürünler ekranları, boş/yükleniyor/hata durumları | İkinci turda POS kabuğu açıldı ama PIN ekranında kaldı, PIN denenmedi; akış adları yalnız paketteki rota ve mesajlardan (`K pos/10:81-82`, `K pos/09:4-5`, `KK 03:171-176`) | Kardo'da bu akışların hepsi vardır ve sıradandır; biz §4'teki kendi tasarımımızla yaparız (görsel bölme, bekleyen ödeme ayrı, onay rozeti). Kardo'yla birebir eşleşme hedeflenmez. |
| TSM ayarları | Sayfa yetkisiz (`K pos/04:25`) | TSM, ÖKC'lerin terminal yönetim merkezi bağlantısıdır; POS-9'da GMP-3 ile aynı `FiscalDevice` arayüzünün bir protokol seçeneği olarak modellenir, gerçek sürücü üretici/TSM anlaşmasıyla gelir. |
| Teslimat ayarları ve paket sipariş sayfaları | Yetkisiz (`K 00:49`) | Platform başına anahtar/şube eşlemesi, otomatik kabul, hazırlık süresi; POS-7'deki `DeliveryPlatform` arayüzü bunları ayar olarak taşır. |
| Kasa açma geçmişi | Yetkisiz (`K 00:50`) | Kasa açılış kayıtlarının listesi (kim, ne zaman, hangi tutar); POS-8 kasa oturumu zaman çizelgesi bunu kapsar. |
| QR menü ve QR sipariş | Ayrı abonelik, dört sayfa kilitli; bilgiler tanıtım sitesinden (`KK 13:9-106`) | Masa QR'ı → menü → sipariş adisyona onay bekleyen kalem olarak düşer, garson çağırma bildirimdir; POS-7'de ayrı kanal ve ayrı modül. Konum koruması, tema, geri bildirim POS dışı. |
| Marş (kurs) davranışının ayrıntısı | Yalnız ayar adı görüldü (`K pos/05:32`) | Kalem marş numarası alır, ilk marş otomatik, sonrakiler "gönder" ile; POS-6. |
| Dinamik fiyatlandırma | Anahtar ek alan açmıyor (`KK 01:70`) | Satışta fiyat sorulan ürün (açık fiyat); POS-4. Zamana göre otomatik fiyat ise promosyon motoru. |
| Onay talebi satır işlemleri, bildirim uygulaması seçenekleri | Görülmedi (`KK 03:147, 169`) | POS-10'daki durum ve kanal modeli. |
| Kasa kapanışı onay ve fark ekranı | Liste boş (`KK 05:239`) | Fark kalem kalem gösterilir, onay yetkilidir; POS-8. |
| Mutfak ve müşteri ekranlarının kendisi | Açılırsa cihaz kaydı oluşturacağı için açılmadı (`K pos/10:82`) | POS-6'daki KDS ve müşteri ekranı tasarımımız. |
| Çevrimdışı çalışma | Bağlantı göstergesi var, yerel veri ve servis çalışanı izi yok (`K pos/09:18`, `K pos/10:79`) | Kardo'da yok sayılır; bizim farkımız (POS-10). |
| Platform adlarının POS'taki karşılığı, kanal raporunun kaynağı | Rapor boş (`KK 08:118-124`) | Kanal = `orderType` + platform; POS-7. |

**`K pos/13`–`K pos/14` ile netleşenler:** satış ekranının istemci
davranışı (hesap bölme, ödeme biçimleri, onay bekleme görünümü; bahşiş
**yok**) kaynak kodundan okundu (`K pos/14:48-54`; §2.2); marş davranışı
(`K kod/A:120-130`, KP-101); TSM ayarları panelde `restaurant_tsm_configs`
olarak var ama içeriği görülmedi (`K pos/13:53`); onay talebi satır
işlemleri: geri çekme, yerinde PIN kararı (`K kod/C:154-157`). Hâlâ
görülemeyenler: panelin oturumlu sayfaları ve PIN sonrası ekranların canlı
ağ trafiği, panel kaynak kodu, `pos_device_command` tür listesi, telefon
uygulamalarının JS paketi (`K pos/14:117-122`).

## 12. Kardo'dan daha iyi: somut farklar

Kayıtlardaki öneriler değerlendirildi; uygun olanlar aşamalara yerleşti,
uymayanlar gerekçesiyle aşağıda.

| Fark | Kardo'da (kayıt) | Bizde | Aşama | Ölçüt |
| --- | --- | --- | --- | --- |
| Çevrimdışı satış | Yok; yalnız entegrasyonsuz kapatma (`K pos/09:18`) | IndexedDB kopyası, komut kuyruğu, çatışma ekranı | POS-10 | 30 dk kesintide satış, çift kalem yok |
| Kör sayım | Yok, kupür sayımı açık (`K pos/08:27`) | Kupürlü kör sayım, fark nedeni zorunlu | POS-8 | Beklenen tutar sayım bitmeden görünmez |
| Kanal başına fiyat | Tek "paket servis fiyatı" (`K pos/01:39`) | Salon/paket/gel-al/platform fiyat listesi, kalıtımlı | POS-7 | Aynı ürün 3 kanalda 3 fiyat |
| Terminal profilleri | Ayarlar işletme genelinde (`K pos/06:39`) | İşletme → profil → terminal kalıtımı | POS-3 | Bar ve salon terminali farklı açılır |
| Rol limitleri | İkili yetki, eşik işletme genelinde (`K pos/07:45`) | Rol başına indirim %, ikram ₺, iptal adedi | POS-4 | Limit aşınca onay |
| Tek promosyon motoru | Üç ayrı ekran, çakışma kuralı yok (`K pos/03:16-17`) | Koşul + zaman + etki + öncelik | POS-4/4b | "Neden bu indirim" açıklaması |
| Tutar hatası önleme | 0,20 ₺ eşikle sonradan yakalar (`K pos/08:12`) | Eşitlik olmadan kapanmaz | POS-5 | `TICKET_UNBALANCED` |
| Entegrasyonsuz kapatma denetimi | Varsayılan açık, izlenmiyor (`KK 02:185`) | Gerekçeli, raporlu, sonradan ÖKC eşleme | POS-9 | Gün sonunda eşlenmemiş listesi |
| Porsiyon | Ayrı kavram yok (`K pos/01:38`) | Porsiyon başına fiyat, reçete katsayısı | POS-2 | Stok katsayıyla düşer |
| Menü yayını | Elle "POS'a aktar", fark ekranı yok | Kaydedince iner, ileri tarihli fiyat | POS-1, POS-1b | Unutulan yayın yok |
| KDS | Yazıcı türü, ayarsız (`KK 10:13`) | İstasyon, hedef süre, gecikme rengi, expo | POS-6 | Ortalama hazırlama süresi raporu |
| Onay deneyimi | "Onay iste" düğmesi, satırda "Onay bekliyor" rozeti, talep paneli; bağlam yok (`K kod/C:133-181`) | Bağlam kartı, rozet, yerinde/uzaktan tek kayıt | POS-10 | Onaylayan ve yöntem raporda |
| Masa kilidi | 4 sn kalp atışı, `423`'te tutan şube/cihaz adı, devralma (`K pos/14:40-43`); devralma kaydı görülmedi | Sahip, süre, devral bildirimi (SSE), sebep kodu | POS-3 | Devralma olay günlüğünde |
| Ayar denetim kaydı | Görülmedi | Her POS ayarı değişikliği işlem geçmişine (54. aşama) | her aşama | Kim, ne zaman, eski/yeni |
| Yetki tutarlılığı | 15'ten fazla rol bayrağı; anahtar yoksa bir yerde izin var, başka yerde yok (`K pos/14:72`; `K kod/C:206, 216-217`) | Tek yetki listesi, varsayılan "yok", rota ve düğme aynı denetim, asıl denetim sunucuda | POS-1 (var), her aşama | Yeni yetki eklenince rolde yoksa düğme gizli ve uç `403` |
| Korumasız rota | Cari hesaplar rotası korumasız, yalnız menüsü korumalı (`K pos/14:73`; `K kod/C:204, 218`) | Her `/satis` rotası ve ucu yetkili; cari `POS_ACCOUNT_MANAGE` | POS-5 | Yetkisiz kişi cari ekranına doğrudan adresle girince `403` |
| Onay süre aşımı | Talepler süre aşımına uğramıyor, yalnız durum değişimiyle kapanıyor (`K pos/14:39`; `K kod/C:183`) | `expiresAt`, "Süresi doldu", talep edenin iptali, yöneticiye push | POS-10 | Süresi dolan talep uygulanmaz (`409 APPROVAL_EXPIRED`) |
| Geri alma denetimi | İkram geri alma, indirim ve servis ücreti kaldırma onay kapısının dışında (`K pos/14:38`) | Geri almalar yetkiye bağlı ve işlem günlüğünde; servis ücreti kaldırma onay kuralında | POS-4 | `UNTREAT`/`REMOVE_DISCOUNT` günlükte yapanla |
| Kaybolan yazdırma hatası | İş ana uygulamaya verilince onaylanıyor; fiziksel hata kayboluyor (`K pos/14:98`; `K kod/C:91`) | Onay baskıdan sonra (`basıldı`/`hata` + kod), sunucu yeniden dener, terminalde iş durumu | POS-6 | Sahte `hata` sonrası iş yeniden denenir ve terminalde görünür |
| Oturumun sunucuda bitmesi | Çıkış ve otomatik kilit yalnız tarayıcıyı temizliyor, oturum tarayıcı deposunda (`K pos/14:74`) | Kısa ömürlü, iptal edilebilir personel oturumu; `401` → kilit ekranı | POS-10 | Çıkıştan sonra eski belirteçle komut `401` |
| Para üstü kaydı | Yalnız ekranda, eksik nakit engellenmiyor (`K pos/14:52-53`) | Alınan nakit ve para üstü kayıtta, eksik nakitte uyarı | POS-5 | Kasa kapanışı nakit mutabakatı bu alanlardan |
| Toplu giriş sınırı | Kodda 2500, mesajda 25, hızlı eklemede yok (`K pos/14:96`) | Tek sunucu sabiti, her ekleme yolunda | POS-1b | Aynı hata kodu ve sayı her yolda |
| Paket ödeme kanalı | Platformun ham metni (`K pos/14:80`) | Normalize kanal (çevrimiçi / kapıda nakit / kapıda kart) | POS-7 | Kasa kapanışında ayrı satır |
| VKN/TCKN | Sağlama denetimi yok, yalnız Pavo'da sorulur (`K pos/14:59`) | Sağlama algoritması, her e-belgede | POS-9 | Geçersiz numara `422` |
| Yeniden açma ve gider silme | Adisyonu yeniden açma ve gider silme onaysız (`K kod/B:160, 200`) | Onay kuralı ve olay kaydı | POS-5, POS-8 | Kural açıkken onaysız yapılamaz |

Değerlendirilip alınmayanlar: "ödeme doğrulamasını kapat" ayarı (tutar
hatası doğurur, alınmadı); Pay.nl (AB pazarı, kapsam dışı); konaklama ürün
tipi (otel kapsam dışı); kampanya simülatörü ve senaryo şablonları (POS-4b
sonrası aday); kiosk siparişi (POS-10 sonrası aday).

`K pos/13`–`K pos/14` ve `K kod/A–D`'den değerlendirilip alınmayanlar:
Hollanda için 4 kartlık sade rapor (pazar dışı, `K pos/14:84`); hata izleme
servisleri (Rollbar/Sentry; POS özelliği değil, `K pos/13:42`); muhasebe ve
dış entegrasyon API'leri (Paraşüt, DIA, WEGS, WeFact, e-tab, SAP Excel,
fatura yapay zekâ okuması, `K pos/13:47, 55`; POS dışı, e-belge POS-9'da);
`copilot`, `ai_config`, `api_keys`, `api_request_logs` (POS dışı,
`K pos/13:56`); Kardo'nun kendi abonelik faturalarını gösteren "ödenmemiş
faturalar" ekranı (`K pos/14:99`; POS özelliği değil); arayüzde çağrılmayan
kasa bakiye yükleme QR'ı (`K kod/B:174`); kiosk kipinde Ctrl kısayollarının
engellenmesi ve gizli "her zaman üstte" kısayolu (`K kod/C:80, 412`; kabuk
ayrıntısı, kasa ajanı/kiosk kipine bırakıldı); 4 sn kalp atışı ve 500 ms
bırakma gecikmesi (bilinçli fark: 60/20 sn kira + SSE); 3 sn tuş kilidi ve
300 ms masa araması gecikmesi gibi arayüz sabitleri (bizde `clientOpId` ve
kendi değerlerimiz); Kardo'nun sadakat modları ve kademeleri (`K kod/B:183,
189`; var olan sadakat modülünün kapsamı); KDS ve müşteri ekranı
rotalarının oturumsuz açılması (`K kod/C:302, 364`; bizde terminal eşleme
belirteci zaten şart).
