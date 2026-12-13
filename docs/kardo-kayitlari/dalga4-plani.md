# Dalga 4 planı: POS'a bağlı olmayan açıklar (fazlar 51-57)

Hazırlanış: 13 Aralık 2026. Yalnızca okuma yapıldı; kod, test ve git değiştirilmedi.
Dayanak: `site-semasi-eslesme.md` (222 satır: 121 var, 27 kısmi, 71 eksik), `final-hedef-listesi.md`
(fazlar 51-54, N maddeleri), `/home/claude/ajan-kilavuzu.md`, `entegrasyon-dalga3` dalındaki kod
(36-50. fazlar dahil).

## 1. Kapsam

- **Alınan:** eşleşme dosyasında POS'a bağlı olmayan 34 açık satırın hepsi (17 eksik, 17 kısmi),
  "Pencere açığı özeti", "Kayıt türü açığı özeti" ve "İlişki kuralları" bölümlerinin POS dışı
  kalemleri, N1-N16'nın POS dışı olanları, final listedeki 51 (G1-G6), 52 (B1-B3, R16),
  53 (P49, P50, G11) ve 54 (P12, P47, G7-G9) fazları.
- **Alınmayan:** kendi satış ekranına bağlı 64 satır (faz sütunu POS-1...10). POS satırlarının içinde
  kalan küçük POS dışı parçalar ayrıca yazıldı (bölüm 5 ve 7).
- **Dalga sonunda beklenen sayı:** 155 var, 10 kısmi, 54 eksik, 3 kapsam dışı. Kalan 64 açığın
  hepsi POS'a bağlıdır.

### N maddelerinin yeri

| N | durum | bu dalgadaki yeri |
|---|---|---|
| N1 sadakat | eksik (satır 36) | 55 |
| N2 dış asistan bağlantısı | eksik (satır 232, 293) | 56 |
| N3 asistan kotası ve ayarları | eksik (satır 117, 231, 291, 292) | 56 |
| N4 e-belge ve gelen faturalar | eksik (satır 118, 185) | 55 |
| N5 fatura satır eşleşmeleri | kısmi (satır 119) | 55 |
| N6 belgeden kalem okuma | kısmi (satır 182, 184) | 55 (yapay zekâ sürücüsü 56'dan) |
| N7 etiketler | bitti (Faz 48: `LedgerTag`, `LedgerTagLink`) | yok |
| N8 numaratör, mutfak ekranı | POS-7 | kapsam dışı |
| N9 planlama ayarları | Faz 41'de bitti; kişi düzeyindeki sınırlar açık (satır 127 içindeki pay) | 56 |
| N10 rehber turları | eksik (satır 38) | 51 |
| N11 yenilikler | eksik (satır 41, 42) | 51 (API yenilikleri satır 297 dahil) |
| N12 API kullanım ve yazma kayıtları | eksik (satır 295, 296) | 52 |
| N13 hesap: profil ve güvenlik | kısmi (satır 45, 46), öncelik yüksek | 54 |
| N14 arayüz dili | listede satırı yok | bu dalgaya alınmadı: bütün ekran metinlerine dokunur, paralel paketlerin hepsiyle çakışır; dalga 4 bittikten sonra tek başına yürütülmeli |
| N15 menü yönetimi ekleri | POS-1 | kapsam dışı |
| N16 gün karşılaştırma | kısmi (satır 250) | 57 cila |

## 2. Açıkların kodda doğrulanması

Her açık `entegrasyon-dalga3` dalında kontrol edildi; hepsi gerçek.

| satır / madde | koddaki kanıt |
|---|---|
| 26 pano dönem görünümü, G1-G3 | `pages/panel/OverviewPage.tsx` (186 satır) gün seçimi ve satış dönemi ayrı; stok, fatura, durum akışı kartı yok; `overview.controller.ts` yalnız `daily`, `today`, `team` uçları |
| G4 kabuk | `PanelLayout.tsx` içinde kırıntı, komut paleti ve kayıt araması yok; rozet yalnız onay ve vardiya talebinde; `routes.tsx` 465. satır `path="*"` doğrudan `/`'e yönlendiriyor (kabuk içinde 404 yok); yardım sayfası yok |
| G5, G6 | dışa aktarma `lib/sheet.ts` ve `lib/download.ts` sayfa sayfa; ortak tarih aralığı bileşeni ve ortak arşiv anahtarı yok |
| 38 rehberler (N10) | yalnız `SetupWizard.tsx` ve `AccountOnboarding` (kurulum adımları); tur ve rehber ilerlemesi tablosu yok |
| 41, 42, 297 yenilikler | sürüm notu tablosu ve sayfası yok; platform panelinde (`platform.controller.ts`) içerik girişi yok |
| 294-296 API (B3, N12) | yalnız satış gönderme anahtarı `SalesApiKey` (kaynağa bağlı); genel okuma API'si, kullanım ve istek kaydı yok |
| B1, B2 | `pos-hub/adapters` içinde yalnız çekme adaptörü (`kardo.ts`); yerel ajan, olay günlüğü, kuru deneme, duraklatma yok; `SalesSource` içinde yalnız son hata ve hata sayısı |
| P49, P50, G11 | `apps/mobile/app/(personel)` içinde izin onayı, vardiya planı (görüntüleme), ekip görevi ve günlük satış var; canlı mesai durumu, birleşik onay kutusu, düzeltme, personel listesi, yönetici ana ekranı, biyometrik kilit (`expo-local-authentication` yok), profil fotoğrafı ve haftalık özet yok |
| 45, 46 hesap (N13) | `auth.controller.ts` içinde ad, e-posta ve parola değiştirme ucu yok (yalnız unuttum/yenile); oturum tablosu yok (`User.passwordChangedAt` tek iptal aracı); `User` içinde profil resmi yok |
| P12 | `Membership` yalnız `roleId` taşıyor; kişiye özel izin istisnası yok |
| G7 | `GET /account/audit-logs` var ama yalnız hesap sahibine (`@OwnerOnly`) ve gizlilik sayfasında kart olarak (`PrivacySections.tsx`); süzgeçli tam ekran ve dışa aktarma yok |
| G8 | destek talebi tablosu ve ekranı yok |
| 44, 283 ayarlar (G9) | `Business` içinde logo yok; açılış/kapanış saati yalnız `BranchSalesTarget.openHour/closeHour` içinde; tek ayar ekranı yok |
| P47 | İK karnesi kodda yok (`karne`, `scorecard` geçmiyor) |
| 118, 185 e-belge (N4) | `billing/invoice-provider.ts` yalnız kendi abonelik faturamız için; gelen e-fatura tablosu yok |
| 119 (N5) | `LedgerInvoiceLine.stockProductId` elle seçiliyor; kalıcı eşleşme tablosu yok |
| 182, 184 (N6) | `InvoiceFormDialog.tsx` pencere; tam sayfa form, XML ve belgeden okuma yok |
| 36 (N1) | sadakat tablosu yok; `Sale` içinde müşteri kimliği yok |
| 117, 231, 291-293 (N2, N3) | yapay zekâ ayarı, kredi, konuşma ve bağlı asistan tablosu yok |
| 134 plan öner | `ShiftPlanPage.tsx`, `ShiftPlanExtras.tsx` içinde öneri yok; hazır vardiyalar (`QuickShift`) pencerede çip |
| 127 (N9 kişi düzeyi) | `PlanningRule`, `StaffingRule`, `Station`, `QuickShift` işletme/şube düzeyinde; kişiye özel haftalık hedef ve en çok saat yok |
| 29, 305 | `finance/finance-reports.service.ts` 180. satır `wasteIncluded: false` |
| 159 | `ReceiptsPage.tsx` sütunları: fiş no, zaman, şube, personel, kalem, toplam, indirim, ödenen, durum (masa, kişi, açılış-kapanış yok) |
| 250 (N16) | `sales-depth.service.ts` `daysSide` yalnız toplam, ödeme ve kanal |
| 254 | masa raporunda masasız satış yalnız özet kart |
| 263 | `staff-matrix` süzgeçleri `range, groupBy, measure, category, group`; ürün çoklu seçimi yok |
| 130 | `person/WorkTabs.tsx` vardiyalar sekmesi tablo; takvim ve "yeni mesai" yok |
| 187 | `routes.tsx` yalnız `finans/sabit-maliyetler` listesi; detay yolu yok |
| 288 | `ModulesPage.tsx` içinde kategori yok; `ModuleDef` içinde kategori alanı yok |

## 3. Paket özeti

| faz | başlık | dal | göç öneki | yeni modül | bağımlılık |
|---|---|---|---|---|---|
| 51 | Pano, kabuk, rehberler ve yenilikler | `faz-51-pano-kabuk` | `20270127000000` | yok (çekirdek) | tasarım koluyla OverviewPage; 52 ve 54 ile "ikinci inen bağlar" |
| 52 | Yerel kasa ajanı, bağlantı günlüğü, veri API'si | `faz-52-kasa-ajani-api` | `20270127000100` | `API_ACCESS` (Veri API'si) | 51 (API yenilikleri bağlantısı), 55 (satış alımı dosyaları) |
| 53 | Telefonda yönetici ekranları | `faz-53-telefon-yonetici` | `20270127000200` | yok (çekirdek) | 54 (web profil sayfasındaki fotoğraf) |
| 54 | Hesap, kişiye özel izin, işlem geçmişi, destek, ayarlar, İK karnesi | `faz-54-hesap-ayarlar` | `20270127000300` | yok (çekirdek) | 53 (profil fotoğrafı ucu), 51 (komut paletine ayar dizini) |
| 55 | e-Belge, fatura eşleşmeleri, belgeden okuma, sadakat | `faz-55-ebelge-sadakat` | `20270127000400` | `LOYALTY` (Sadakat) | 56 (yapay zekâ okuma sürücüsü), 52 (satış alımı dosyaları) |
| 56 | Asistan, kota, dış asistan bağlantısı, vardiya önerisi | `faz-56-asistan-oneri` | `20270127000500` | `AI` (Yapay zekâ asistanı) | 55 (okuma sürücüsü kaydı) |
| 57 | Cila 5: küçük kısmi satırlar | `faz-57-cila` | `20270127000600` (yalnız gerekirse) | yok | modül kategorisi alanı: sonra inen paketler kendi modülüne kategori verir |

Bağımlılıkların hiçbiri başlamayı engellemez; hepsi "ikinci inen bağlar" kuralıyla çözülür
(bölüm 6.1). Bütün paketler aynı anda başlayabilir.

## 4. Paketler

Her pakette geçerli olanlar (ajan kılavuzundan, burada tekrar edilmez): yeni tablo için
`account_id`, RLS ve `tenant_isolation`, `TENANT_MODELS`, `apply-app-role.js` izinleri, hesap verisi
dışa aktarımı (`privacy.service.ts`), ikinci hesabın okuyamadığını ve değiştiremediğini gösteren e2e,
`AUDIT_ACTIONS`, onaylı yıkıcı işlem ve arşivle / geri al, `docs/asama-NN.md` ve README satırı,
Türkçe metin. Satılabilir alan açan pakette modül varsayılan kapalı, kilitlenebilir, `pricing.ts`
fiyatlı ve `docs/ucretli-moduller.md` güncel; "modül kapalı" (403 `MODULE_DISABLED`) ve normal yol
ikisi de test edilir.

Dış hesap ve harcama yok. Dış servis isteyen her yer, 47. ve 48. fazdaki ödeme ve e-Arşiv
sürücüsü desenindeki gibi (`invoice-provider.ts`, `phone/sms.ts`) sağlayıcıdan bağımsız arayüz +
`none` (varsayılan, kapalı) + `fake` ya da `memory` (testler) sürücüsüyle kurulur. Gerçek sağlayıcı
yazılmaz; arayüz ve `docs/` altında "nasıl bağlanır" notu bırakılır.

---

### Faz 51: Pano, kabuk, rehberler ve yenilikler

**Kapsam:** G1, G2, G3, G4, G5, G6, N10, N11. Satırlar: 26 (Anasayfa dönem görünümü), 38
(Rehberler), 41 (Yenilikler), 42 (Yenilik detayı), 297 (API yenilikleri: aynı kayıt, kapsamı API).
Pencere açığı: komut paleti, yardım penceresi (sayfa rehberi ve ilk adımlar), rehber kutusu ve tur
balonları, ortak tarih aralığı seçici. Kayıt türü: rehber ilerlemesi (kısmi), yenilik (yok).
İlişki kuralları: zayıf yan 17 (turda "Geri" ve "sonra hatırlat"), 14 (raporlarda üst sınır açık
yazılır: ortak tarih bileşeninde).

**Yapılacaklar**
- Pano (G1-G3, satır 26): tek dönem seçici (bugün, dün, bu hafta, geçen hafta, bu ay, özel aralık)
  adreste tutulur ve bütün kartlara uygulanır, önceki dönem farkıyla. Yeni kartlar: kısayol ızgarası
  (kişinin yetkisi ve açık modüllerine göre), stok nabzı (kritik altı, son zayi; STOCK açıksa),
  son faturalar (onay bekleyen, vadesi geçen; FINANCE açıksa), durum akışı (işlem kaydından,
  türe ve tarihe göre süzülen tam sayfa `/panel/akis`), haftalık satış eğilimi ve özet cümlesi,
  şube bazlı haftalık personel maliyeti, kasa verisi tazeliği, yeni dikkat türleri
  (`overview/attention.ts`).
- Kabuk (G4): üst çubukta sayfa adı ve kırıntı; komut paleti (Ctrl+K / Cmd+K, "ara veya git":
  sayfalar, ayarlar, kayıtlar); kayıt araması için yeni `GET /search?q=` (kişi, şube, işletme,
  görev, fiş no; modül açıksa cari, fatura, stok kartı; her sonuç izin ve şube kapsamıyla
  süzülür); menü rozetleri genişler (okunmamış yenilik, bekleyen onay türleri); canlı nabız şeridi
  (içerideki kişi, bugünkü ciro, bekleyen onay); yardım sayfası `/panel/yardim` (sayfa rehberi, ilk
  adımlar, rehberler, destek bağlantısı); kabuk içinde 404 sayfası (panel altında bilinmeyen yol).
- Ortak desenler (G5, G6): `ExportMenu` (Excel, CSV, PDF, yazdır), `DateRangeField` (hazır
  aralıklar + iki aylık takvim + üst sınır iletisi), `useUrlFilters` (süzgeçler adreste),
  `ArchiveToggle` ve arşiv listesi yardımcısı; `docs/ortak-desenler.md`.
- Rehber turları (N10): sayfa başına etkileşimli tur (yalnız yetkili olunan sayfalar, "Geri",
  "sonra hatırlat", "bir daha gösterme"), `/panel/rehberler` listesi ve tamamlanma durumu; kurulum
  sihirbazı rehberler listesinin ilk bölümü olur.
- Yenilikler (N11, satır 297): platform panelinde sürüm notu girişi (başlık, metin, ilgili sayfa,
  ilgili modül ve izin, kapsam: panel ya da API, "kırıcı değişiklik" işareti, yayın tarihi);
  `/panel/yenilikler` liste ve detay, menüde "yeni" rozeti, hesabın açık modüllerine ait olanlar
  öne çıkar; "dene" bağlantısı ilgili sayfaya gider; kırıcı API değişikliği hesap sahibine e-posta
  ve bildirim olarak önceden gider.

**Ana dosyalar:** `apps/api/src/overview/` (yeni dosyalar: `pano-*.service.ts`, `activity.service.ts`),
yeni `apps/api/src/search/`, yeni `apps/api/src/guides/`, yeni `apps/api/src/release-notes/` (hesap
ucu ve ayrı `platform-release-notes.controller.ts`), `apps/web/src/pages/panel/overview/` (yeni
kart dosyaları), `components/shell/` (kırıntı, palet, nabız, 404), `components/table/` (ortak
desenler), `pages/panel/HelpPage.tsx`, `GuidesPage.tsx`, `ReleaseNotesPage.tsx`,
`pages/platform/` içinde yeni sürüm notu sayfası.

**Ortak dosyalar:** `schema.prisma`, `app.module.ts`, `tenant-filter.ts`, `audit.ts`,
`privacy.service.ts`, `notifications/preferences.ts` (yenilik kategorisi), `NotificationBell.tsx`,
`routes.tsx`, `PanelLayout.tsx` (en çok bu paket dokunur), `PlatformLayout.tsx`, `client.ts`,
`types.ts`, `queries.ts`, `OverviewPage.tsx` (yalnız tek satırlık bağlar), `SetupWizard.tsx`.

**Göç öneki:** `20270127000000` (rehber ilerlemesi, sürüm notu, sürüm notu okundu işareti).

**Bağımlılık:** Pano sayfaları tasarım koluna ait (kılavuz). Kartlar yeni dosyalarda yazılır,
`OverviewPage.tsx`'e yalnız tek satırlık bağ eklenir; demo dosyalarına dokunulmaz, gereken demo
verisi raporda listelenir. 52 ile: API yenilikleri sekmesinin bağlantısı; 54 ile: komut paletinin ayar
dizinini okuması (bölüm 6.1).

**Varsayılanlar**
- Durum akışı ayrı tablo açmaz, `AuditLog`'dan okur; her eylem türü bir izne ve (varsa)
  `meta.branchId` ile şube kapsamına bağlanır; yetkisi olmayan satır gösterilmez. Hesap sahibi her
  şeyi görür.
- Kayıt araması tam metin dizini açmaz; `ILIKE` ile en fazla 8 sonuç / tür, en az 2 karakter,
  istek sınırı ile.
- Rehber ilerlemesi kullanıcı + hesap başına tutulur (`account_id` ile, RLS'li).
- Sürüm notu içeriği platform tarafındadır (hesaba ait değildir, RLS dışı, `users` tablosu gibi);
  okundu işareti hesaba aittir. Yeni kayıt yoksa sayfa boş durum gösterir; ilk içerik olarak dalga 4
  özellikleri yazılır.
- Ortak bileşenler yalnız bu paketin dokunduğu sayfalara ve dalga 4'te başka paketin dokunmadığı
  en çok 5 öncü listeye uygulanır (öneri: Kişiler, Görevler, İzinler, Puantaj, Roller); kalan sayfalar
  sonraki bir taramaya bırakılır ve belgede listelenir.
- Kısayol ızgarası kişi başına düzenlenebilir değil (ilk sürüm); yetki ve modülden türetilir.

---

### Faz 52: Yerel kasa ajanı, bağlantı günlüğü, veri API'si

**Kapsam:** B1, B2, B3, R16, N12. Satırlar: 294 (API anahtarları), 295 (API kullanım), 296 (API
yazma kayıtları). Pencere açığı: Anahtar Oluştur. Kayıt türü: API anahtarı (kısmi), API istek ve
yazma kaydı (yok). İlişki kuralı: zayıf yan 14 (sınır aşımı anlaşılır iletiyle reddedilir).

**Yapılacaklar**
- Yerel kasa ajanı (B1): yeni klasör `apps/kasa-ajani` (Node 20, bağımlılıksız, ESM JavaScript,
  `node --test`). Kasa bilgisayarında salt okuyan program: panelden indirilen yapılandırma dosyası
  (kaynak, şube, anahtar), sınama (`--sina`), keşif (klasördeki dosyaları ve biçimi tanır), geçmiş
  aktarma (tarih aralığı), kuyruk ve yeniden deneme, kalp atışı. Adaptör arayüzü + iki adaptör:
  `klasor` (kasanın dışa verdiği CSV/JSON klasörünü izler; mevcut `sales/mapping.ts` sütun eşlemesini
  kullanır) ve `ornek` (deneme verisi üretir). Markaya özel veritabanı adaptörleri yazılmaz; nasıl
  ekleneceği `docs/kasa-ajani.md`'de anlatılır. Windows için zamanlanmış görev kurulum betiği
  (`schtasks`), tek tıkla indirme paneldeki kasa bağlantı merkezinde.
- Bağlantı günlüğü (B2, R16): her gönderim, çekme ve ajan kalp atışı için olay kaydı (kabul, ret,
  satır sayısı, hata kodu, süre); kaynak kartında günlük kabul/ret sayacı; "gecikti" ve ikinci eşik
  "koptu"; kaynak duraklatma (duraklatılmış kaynağa gelen gönderim 423 ile reddedilir, olay yazılır);
  kuru deneme (`dryRun=1`: doğrular, yazmaz); hata koduna göre arıza kılavuzu (panelde açıklama ve
  çözüm adımı).
- Veri API'si (B3): hesap düzeyinde anahtar (ad, salt okuma ya da okuma+yazma kapsamı, şube
  kapsamı, son kullanma, son kullanım, iptal); `/v1/` altında salt okuma uçları (şubeler, personel
  listesi (hassas alan yok), vardiyalar, giriş-çıkış, satış özeti ve fişler, stok seviyeleri), her biri
  modül açıksa çalışır; sayfalama ve tarih sınırı.
- Kullanım ve yazma kayıtları (N12): anahtar başına günlük istek ve ret sayısı, reddedilenler
  nedenleriyle; dış kaynaklı her yazma (satış gönderme anahtarları dahil) "kaynak: API" olarak
  listelenir ve işlem geçmişine düşer.
- Panel: `/panel/ayarlar/api` sekmeleri: anahtarlar, kullanım, yazma kayıtları, yenilikler (51'in
  sürüm notlarına bağlantı); kasa bağlantı merkezinde "Yerel ajan" ve "Olay günlüğü" sekmeleri.

**Ana dosyalar:** yeni `apps/kasa-ajani/`, yeni `apps/api/src/api-access/` (anahtar, guard, `/v1`
denetleyicileri, kullanım sayacı), `apps/api/src/pos-hub/` (ajan, olay günlüğü), `sales/ingest.ts`
(kuru deneme, duraklatma, olay yazımı), `pages/panel/ApiAccessPage.tsx`, `PosHubPage.tsx` yeni
sekmeleri, `SalesSourcesPage.tsx` (olay sayacı).

**Ortak dosyalar:** `schema.prisma` (`SalesSource` alanları dahil), `app.module.ts`, `tenant-filter.ts`,
`audit.ts`, `privacy.service.ts`, `permissions.ts`, `role-templates.ts`, `modules.ts`, `pricing.ts`,
`notifications/preferences.ts`, `routes.tsx`, `PanelLayout.tsx`, `client.ts`, `types.ts`,
`queries.ts`, `lib/permissions.ts`, `lib/modules.ts`, `sales/dto.ts` (yalnız ekleme),
`docs/ucretli-moduller.md`, `.env.example`, README.

**Göç öneki:** `20270127000100` (yerel ajan, kaynak olayı, `sales_sources.paused_at` ve ikinci eşik,
API anahtarı, API günlük kullanım, API ret kaydı).

**Bağımlılık:** 55 aynı satış alımı yoluna müşteri alanı ekler (bölüm 6.2). 51 ile API yenilikleri.

**Varsayılanlar**
- Yeni modül `API_ACCESS` ("Veri API'si ve dış bağlantılar"), varsayılan kapalı, şube başı aylık
  ₺190 öneri fiyatı, kategori "Bağlantılar". Yeni izin `API_MANAGE` (hesap kapsamı; şablonlarda yalnız
  Hesap Sahibi). Yerel ajan ve olay günlüğü mevcut `POS_HUB` modülüne ve `POS_HUB_MANAGE` iznine
  bağlıdır; olay sayacı `SALES_MANAGE` ile satış kaynakları sayfasında da görünür.
- Mevcut `SalesApiKey` değişmez ve geriye uyumludur; API sayfası onları "yazma (satış gönderme)"
  anahtarı olarak listeler. Yeni anahtar yalnız ilk oluşturulduğunda bir kez gösterilir, tuzlu özeti
  saklanır.
- İstek kaydı ham gövde saklamaz; yol, durum kodu, süre ve ret nedeni tutar; günlük toplam
  sınırsız, satır ayrıntısı 90 gün.
- Hız sınırı: anahtar başına dakikada 120 istek (mevcut `rate-limit.ts` ile).
- Ajan paketlenmiş tek dosyalık program olarak derlenmez (yeni bağımlılık gerekir); Node kurulu
  bilgisayarda çalışır, bu sınır belgede yazılır.
- Bildirim: ajan "koptu" eşiğini aşınca mevcut kasa verisi gecikme bildirimiyle aynı kategoriye düşer.

---

### Faz 53: Telefonda yönetici ekranları

**Kapsam:** P49, P50, G11. Eşleşme dosyasında satırı yok (Kardo'nun patron uygulaması); final
listenin 53. fazıdır.

**Yapılacaklar (apps/mobile)**
- Yönetici ana ekranı (G11): canlı ciro (SALES açıksa), şu an içeride / molada / geç kalan,
  bugün dikkat isteyenler, "beni bekleyenler" (onay sayıları); "Durum" sekmesi.
- Canlı mesai durumu (P49): şube seçimli, kişi satırından arama ve kişi kartına geçiş.
- Birleşik onay kutusu: mevcut `/approvals` uçlarıyla izin, vardiya talebi, açık vardiya, fazla
  mesai, giriş-çıkış düzeltmesi, operasyonel talepler; tekli ve toplu onay/ret, gerekçe.
- Giriş-çıkış düzeltmesi yazma (zorunlu neden), vardiya yazma ve düzenleme (mevcut
  `vardiya-plani` ekranı görüntülemeden yazmaya çıkar, çakışma uyarısıyla), personel listesi ve
  salt okunur kişi kartı.
- Uygulama kilidi (P50): yüz/parmak izi ile açılış, arka plandan dönüşte süre ayarlı yeniden
  sorma, cihazda biyometri yoksa uygulama içi PIN.
- Profil fotoğrafı (P50): kişi kendi fotoğrafını yükler, kırpar, kaldırır; API'si bu pakette.
- Haftalık kişisel özet (P50): pazartesi sabahı bildirim + ekran (geçen hafta saat, geç kalma,
  mola, görev, prim); hem personel hem yönetici kendi özetini görür.

**Ana dosyalar:** `apps/mobile/app/(personel)/` yeni ekranlar (`yonetici.tsx`, `durum.tsx`,
`onaylar.tsx`, `duzeltme.tsx`, `personel.tsx`, `kisi.tsx`, `profil.tsx`, `haftalik-ozet.tsx`),
`apps/mobile/src/lib/` (kilit, izin), `apps/mobile/src/api/`; API: yeni
`overview/mobile-home.service.ts` + `overview/mobile.controller.ts`, yeni `me/avatar` ve
`me/weekly-summary` uçları (yeni dosya `auth/avatar.controller.ts` ya da `workforce/` altında ayrı
dosya), haftalık özet zamanlayıcısı (`notices` altında yeni dosya).

**Ortak dosyalar:** `schema.prisma` (`User` modeline fotoğraf alanları), `app.module.ts`,
`notifications/preferences.ts` (haftalık özet kategorisi), `audit.ts`, `privacy.service.ts`
(fotoğraf dışa aktarımı), `apps/mobile/package.json` ve kilit dosyası, `client.ts` ve `types.ts`
(web, yalnız fotoğraf alanı), README.

**Göç öneki:** `20270127000200` (`users.avatar_key`, `users.avatar_mime`, haftalık özet gönderim
kaydı).

**Bağımlılık:** 54'ün web profil sayfası fotoğraf denetimini bu paketin ucuyla kurar (bölüm 6.1).

**Varsayılanlar**
- Yeni bağımlılık: `expo-local-authentication` (Expo'nun resmi paketi, `npx expo install` ile tam
  adıyla); raporda adı verilir. Başka bağımlılık eklenmez; fotoğraf kırpma için mevcut
  `expo-camera` ve basit kare kırpma kullanılır, galeri seçimi gerekiyorsa `expo-image-picker`
  (resmi paket) tek ek olarak kabul edilir ve raporda yazılır.
- Kilit varsayılan kapalı, kişi açar; açıkken 5 dakika arka planda kalınca yeniden sorar (ayar:
  hemen, 1, 5, 15 dakika).
- Profil fotoğrafı kullanıcıya aittir (hesaplar arası ortak), `users` tablosunda durur; dosya mevcut
  özlük fotoğrafı deposu desenindeki gibi saklanır; en çok 2 MB, JPEG/PNG/WebP, sunucuda yeniden
  boyutlanmaz (ilk sürüm).
- Web PWA (`/m`) bu fazda yönetici ekranı almaz; panel zaten telefona uyumlu. Kişisel haftalık özet
  ve fotoğraf PWA'ya da eklenir (`staff/` altında yeni dosya).
- Testler: `cd apps/mobile && npx jest --ci` ve `npx tsc --noEmit -p tsconfig.json` (mobil kök
  çalışma alanında değil; iniş adımında ayrıca koşulur).

---

### Faz 54: Hesap, kişiye özel izin, işlem geçmişi, destek, ayarlar, İK karnesi

**Kapsam:** P12, P47, G7, G8, G9, N13. Satırlar: 44 (Ayarlar), 45 (Hesap › Profil), 46 (Hesap ›
E-posta ve Şifre), 283 (İşletme Bilgileri). POS satırlarının POS dışı payı: 284 İşletme Ayarları'nın
"tek ayar ekranı" kısmı. Pencere açığı: Yeni Destek Talebi, yardım penceresindeki destek. Kayıt
türü: destek talebi (yok), işletme bilgileri (kısmi). İlişki kuralı: zayıf yan 13 (hassas ayar
kaydet düğmesiyle ve işlem kaydıyla değişir), 12 (detay sayfası formdaki bütün alanları gösterir).

**Yapılacaklar**
- Hesap (N13): `/panel/hesabim` profil (ad, telefon (mevcut doğrulamayla), fotoğraf: 53'ün ucu)
  ve güvenlik (parola değiştirme mevcut parolayla; e-posta değiştirme yeni adrese doğrulama
  bağlantısıyla, eski adrese uyarı; açık oturumlar ve cihazlar listesi, tekli ve "diğerlerini kapat").
  Personel aynı sayfayı `/m` altında görür.
- Kişiye özel izin (P12): kişi kartında "izin istisnaları": rolden bağımsız ver / geri al, kapsam
  (hesap, işletme, şube, kendisi) ve isteğe bağlı bitiş tarihi; `/me/access` sonucuna yansır; roller
  sayfasındaki karşılaştırma tablosunda istisnası olan kişiler işaretlenir.
- İşlem geçmişi (G7): `/panel/islem-gecmisi` tam ekran: kişi, eylem türü, kayıt türü, şube, tarih
  süzgeci (adreste), kayıt detayına geçiş, Excel/CSV; yeni izin ile sahip dışındaki yöneticiye de
  açılır.
- Destek talebi (G8): tür, konu, telefon, açıklama, dosya; açılan sayfa, hesap, tarayıcı ve sürüm
  bilgisi kendiliğinden eklenir; talep listesi ve yazışma; platform panelinde talep kutusu, yanıt,
  durum; yanıt bildirim ve e-postayla gelir; e-postayla yanıtlama sağlayıcıdan bağımsız gelen posta
  ucu ile (varsayılan kapalı).
- Ayarlar merkezi ve işletme bilgileri (G9, satır 44, 283): `/panel/ayarlar` tek giriş: sekmeler
  (işletme, şubeler, personel ve planlama, mesai ve mola, bildirim ve hatırlatma, finans, stok, satış,
  modüller, hesap); arama kutusu bütün ayar başlıkları ve anahtar sözcüklerde arar; her ayarın yanında
  hangi şubeleri etkilediği yazar; ayar kartları mevcut sayfalara gider ya da yerinde açılır. İşletme
  bilgilerine logo (yükle, kaldır) ve şube başına haftalık çalışma saatleri (gün gün açılış, kapanış,
  kapalı gün) eklenir; iş günü kesim saati aynı kartta gösterilir; son değişiklikler işlem geçmişinden
  okunur.
- İK karnesi (P47): dönem seçimli kişi bazlı 0-5 puan: dakiklik, devamsızlık, mola aşımı, görev
  başarı oranı ve değerlendirme puanı, denetim puanı (şube düzeyinden kişiye: o dönemde o şubede
  çalışma payıyla), uyarı/teşekkür kayıtları; ağırlıklar işletme ayarı; "dönemin en iyisi"; kişi
  kartında karne kartı; Excel ve PDF.

**Ana dosyalar:** yeni `apps/api/src/auth/account-settings.controller.ts` ve servisleri (oturum,
e-posta değişimi), `common/auth.guard.ts` ve `common/token-verifier.ts` (oturum kimliği denetimi),
`access/access.service.ts` (istisnaların birleşmesi), yeni `apps/api/src/support/` (hesap ve
`platform-support.controller.ts`), `businesses/` (logo, çalışma saatleri), yeni `reports/hr-score.*`,
`privacy.controller.ts` yerine yeni `audit/audit.controller.ts`; web: `pages/panel/account/`,
`pages/panel/settings/SettingsHubPage.tsx` ve `settingsIndex.ts`, `AuditTrailPage.tsx`,
`pages/panel/support/`, `pages/platform/` içinde destek sayfası, `person/` içinde istisna ve karne
kartları, `BusinessesPage.tsx`, `BranchesPage.tsx`.

**Ortak dosyalar:** `schema.prisma` (`User`, `Business`, `Branch` modellerine ilişkiler),
`app.module.ts`, `tenant-filter.ts`, `audit.ts`, `privacy.service.ts`, `permissions.ts`,
`role-templates.ts`, `notifications/preferences.ts` (destek yanıtı), `NotificationBell.tsx`,
`routes.tsx`, `PanelLayout.tsx` (Yönetim grubu ve kullanıcı menüsü), `PlatformLayout.tsx`,
`client.ts`, `types.ts`, `queries.ts`, `lib/permissions.ts`, `.env.example`, README.

**Göç öneki:** `20270127000300` (kullanıcı oturumu, e-posta değişim isteği, kişi izin istisnası,
destek talebi, mesajı ve eki, `businesses.logo_key`, şube çalışma saati, İK karnesi ayarı).

**Bağımlılık:** 53 (fotoğraf ucu), 51 (komut paleti ayar dizinini okur). Bu paket en büyüğüdür;
sıra önerisi: N13, G9, P12, G7, G8, P47.

**Varsayılanlar**
- Oturum: girişte oturum satırı açılır, jetona oturum kimliği eklenir; oturum kimliği olmayan eski
  jetonlar süreleri dolana kadar geçerli kalır (geriye uyum). Oturum ve e-posta değişimi kullanıcı
  düzeyindedir (`users` gibi hesap dışı, RLS'siz), yalnız kendi `user_id` ile erişilir ve kişisel veri
  dışa aktarımına (`/me/export`) eklenir.
- E-posta değişince doğrulanana kadar eski adres geçerli; parola değişince diğer oturumlar kapanır
  (mevcut `passwordChangedAt` davranışı korunur).
- İzin istisnası `OWN` iznini veremez ve alamaz; hassas izin (`PERSONNEL_SENSITIVE`, `PAYROLL_*`,
  `FINANCE_APPROVE`) verilirken onay penceresi uyarır; modül kapalıysa istisna da etkisizdir.
  Yetki: `ROLE_MANAGE` + `MEMBER_MANAGE`.
- Yeni izinler: `AUDIT_VIEW` (hesap kapsamı; Hesap Sahibi ve İşletme Yöneticisi şablonu),
  `SUPPORT_CREATE` (Hesap Sahibi, İşletme Yöneticisi, Şube Müdürü). Karne `REPORT_VIEW` +
  `PERSONNEL_VIEW` ile; personel kendi karnesini görmez (işletme ayarıyla açılabilir, varsayılan kapalı).
- Logo en çok 1 MB, yalnız PNG, JPEG ya da WebP (SVG kabul edilmez: betik taşıyabilir); çalışma saati
  kaydedilince ciro hedefindeki `openHour/closeHour` aynı değerden doldurulur, iş günü kesim saati
  kendiliğinden değişmez ("öneri" düğmesi verilir).
- Ayarlar merkezi mevcut ayar sayfalarını taşımaz, yerinde bırakır; merkez onları dizinler ve bağlar.
- Destek e-postayla yanıt: `SUPPORT_INBOUND_DRIVER=none` (varsayılan), `fake` (testler).

---

### Faz 55: e-Belge, fatura eşleşmeleri, belgeden okuma, sadakat

**Kapsam:** N4, N5, N6, N1. Satırlar: 118 (WEGS Ayarları), 185 (WEGS Gelen Faturalar), 119 (Fatura
Satır Eşleşmeleri), 182 (Yeni Satış Faturası), 184 (Yeni Alış Faturası), 36 (Kardo Loyalty).
Pencere açığı: WEGS Filtreler, Eşleştirme Ekle, AI ile Kalemleri Oku, Kardo Loyalty'ye Abone Ol.
Kayıt türü: e-belge entegratör ayarı, gelen e-fatura, fatura satır eşleşmesi, sadakat programı (yok).
İlişki kuralları: 1 (taslak stoğa ve maliyete dokunmaz: gelen e-fatura alış taslağına dönüşür, etki
onayda), zayıf yan 3 (taslak hiçbir bakiyeye girmez), zayıf yan 2 (belge silinmez, iptal edilir).

**Yapılacaklar**
- e-Belge (N4): `/panel/finans/e-belge` ayarları (entegratör seçimi, kullanıcı bilgisi şifreli,
  "bağlantıyı dene", hata nedeni açık); gelen e-fatura listesi (tarih, gönderen VKN, tutar, durum,
  süzgeçler adreste); satırdan taslak alış faturasına dönüştürme (tedarikçi carisi VKN ile bulunur
  ya da önerilir); ödeme yöntemi eşlemesi; UBL-TR XML dosyası yükleyerek elle içe alma (gerçek,
  sağlayıcısız çalışır).
- Fatura satır eşleşmeleri (N5): kalıcı eşleşme listesi (tedarikçi VKN + satır metni / barkod /
  tedarikçi ürün kodu → stok kartı, birim, çarpan); "yalnızca eşlenmemiş" süzgeci; tek aday varsa
  öneri; eşleşme fatura formunda ve gelen e-faturada kendiliğinden uygulanır; onaylanınca
  kaydedilir.
- Tam sayfa fatura formu (satır 182, 184): `/panel/finans/faturalar/yeni?tur=alis|satis` ve
  düzenleme yolu; mevcut pencere bileşeni sayfa kipinde kullanılır; XML eki ve içe alma;
  "Belgeden oku" (N6): yüklenen görsel/PDF için `InvoiceReader` arayüzü, kullanıcı onaylamadan
  hiçbir kalem kaydedilmez.
- Sadakat (N1): yeni `LOYALTY` modülü. Program türleri: damga (n alımda 1 ödül), para puan,
  yüzdelik indirim kademesi; üye kaydı (ad, telefon, rıza tarihi), puan hareketleri (kazanım, kullanım,
  düzeltme, süre dolumu); kazanım iki yoldan: satış alımında isteğe bağlı müşteri alanı (telefon ya
  da üye kodu; `registerSalesHook` ile) ve personel ekranında (`/m`) "puan ver / ödül kullan"; ödül
  kullanımı müşteriye SMS kodu ya da üye kartı koduyla doğrulanır; panelde üyeler, program, hareketler,
  rapor (aktif üye, kazanılan / kullanılan puan, geri gelme oranı); FINANCE açıksa müşteri cari
  kartında sadakat sekmesi.

**Ana dosyalar:** yeni `apps/api/src/finance/e-belge/` (sağlayıcı arayüzü, UBL ayrıştırıcı, gelen
fatura servisi), `finance/invoices.service.ts` (eşleşme uygulama), yeni `finance/line-matches.*`,
yeni `apps/api/src/loyalty/`, `sales/normalized.ts`, `sales/sales-writer.ts` (müşteri alanı); web:
`pages/panel/finance/` (EInvoicePage, LineMatchesPage, InvoiceFormPage, `InvoiceFormDialog.tsx`),
yeni `pages/panel/loyalty/`, `pages/staff/` (puan ekranı), `PartyDetailPage.tsx` (sekme).

**Ortak dosyalar:** `schema.prisma` (`Sale` alanı dahil), `app.module.ts`, `tenant-filter.ts`,
`audit.ts`, `privacy.service.ts`, `permissions.ts`, `role-templates.ts`, `modules.ts`, `pricing.ts`,
`notifications/preferences.ts` (gelen e-fatura), `NotificationBell.tsx`, `routes.tsx`,
`PanelLayout.tsx`, `StaffShell.tsx`, `client.ts`, `types.ts`, `queries.ts`, `lib/permissions.ts`,
`lib/modules.ts`, `sales/dto.ts` (yalnız ekleme), `apply-app-role.js`, `docs/ucretli-moduller.md`,
`.env.example`, README.

**Göç öneki:** `20270127000400` (e-belge ayarı, gelen e-fatura ve satırı, satır eşleşmesi, sadakat
programı, üyesi, hareketi, `sales.customer_ref`).

**Bağımlılık:** 56 (yapay zekâ okuma sürücüsü), 52 (satış alımı dosyaları; bölüm 6.2).

**Varsayılanlar**
- e-Belge FINANCE modülünün içindedir (yeni modül değil); ayar `FINANCE_MANAGE`, dönüştürme
  `INVOICE_CREATE`, eşleşme yönetimi `INVOICE_CREATE` (stok kartına bağlama STOCK açıksa).
- Sürücü `EINVOICE_DRIVER=none` (varsayılan: entegratör yok, yalnız XML ile içe alma), `fake`
  (testler: sahte gelen fatura listesi). Gerçek entegratör yazılmaz; `docs/e-belge-entegrator.md`.
- `INVOICE_READER_DRIVER=none` (varsayılan; düğme "okuyucu bağlı değil" der), `fake` (testler).
  XML dosyası her zaman yerel ayrıştırıcıyla okunur, sürücü gerekmez.
- Gelen e-fatura satırı silinmez; "yok say" ile arşivlenir, geri alınır.
- `LOYALTY` modülü: varsayılan kapalı, öneri fiyatı şube başı aylık ₺290, kategori "Satış ve
  müşteri"; başka modül gerektirmez (satış alımından kazanım SALES açıksa çalışır). İzinler:
  `LOYALTY_MANAGE` (program ve rapor; İşletme Yöneticisi, Şube Müdürü), `LOYALTY_OPERATE` (puan ver,
  ödül kullan; Personel şablonu dahil).
- Üye telefonu kişisel veridir: rıza tarihi zorunlu, dışa aktarıma girer, üye silinince hareketler
  anonimleşir. SMS yalnız işlem bilgisi (kod ve bakiye) için, mevcut `SmsSender` ile; pazarlama
  SMS'i yok. `SMS_DRIVER=none` iken kod ekranda üye kartı koduyla doğrulanır.
- Satıştaki müşteri alanı ham telefon olarak değil, normalleştirilmiş telefonun tuzlu özeti ya da üye
  kodu olarak saklanır.

---

### Faz 56: Asistan, kota, dış asistan bağlantısı, vardiya önerisi

**Kapsam:** G12, N2, N3, N9'un kişi düzeyi payı. Satırlar: 117 (AI Ayarları), 231 (Kardo Asistan),
232 (Yapay Zekâ Bağlantısı), 291 (AI Kredisi › Bakiye), 292 (AI Kredisi › Kullanım geçmişi), 293
(AI - MCP), 134 (Mesai Yönetimi › Toplu Giriş: "Plan öner" ve hazır vardiya şeridi). POS satırının
POS dışı payı: 127'deki kişiye özel planlama sınırları. Pencere açığı: Kardo Asistan yan paneli
(model seçimi, hazır sorular, geçmiş, belge ekleme), Modeller hakkında bilgi, Model sırasını yönet,
Eklentiyi seç, "API anahtarıyla bağlan" ve bağlantı rehberleri. Kayıt türü: AI ayarı, asistan
konuşması, AI kredi hareketi, bağlı asistan (yok); vardiya kuralları (kısmi).

**Yapılacaklar**
- Asistan (G12): panelde yan panel: soru-yanıt, hazır soru önerileri, konuşma geçmişi, belge ekleme
  (yalnız metin/PDF metni); asistan yalnız soranın kendi yetki ve şube kapsamındaki veriyi okur
  (araçlar mevcut servisleri `Access` ile çağırır); yanıtın hangi veriden geldiği gösterilir.
  Sağlayıcı yokken de çalışan kural tabanlı yanıtlayıcı: en az 10 hazır soru (bugün kim geç kaldı,
  dünkü ciro, bekleyen onaylar, kritik stok, bu haftanın fazla mesaisi vb.).
- Ayarlar ve kota (N3, satır 117, 291, 292): sağlayıcı ve model sırası, özellik bazında aç/kapa,
  aylık kredi bakiyesi, kişi başı sınır, bitmeden önce uyarı, kullanım geçmişi (kişi, özellik, kredi),
  Excel.
- Dış asistan bağlantısı (N2, satır 232, 293): kişi kendi adına bağlantı jetonu üretir (salt okuma
  varsayılanı); bağlı asistan listesi, son erişim ve okunan kapsam, tek tıkla kesme; elle yazılmış
  en küçük MCP sunucusu (JSON-RPC 2.0: `initialize`, `tools/list`, `tools/call`; asistanın araçlarıyla
  aynı salt okuma araçları); bağlantı rehberi sayfası.
- Vardiya önerisi (satır 134): kural tabanlı "Plan öner": seçilen hafta ve şube için kadro kuralı
  (`StaffingRule`), istasyon, müsaitlik, onaylı izin, haftalık sınır ve dinlenme kurallarına göre
  taslak vardiyalar; önizleme ve onayla uygulanır, tek adımda geri alınır; hazır vardiyalar ızgaranın
  üstünde tek tıkla atanan şerit olur. Yapay zekâ gerekmez; AI açıksa yalnız "neden bu öneri"
  açıklaması eklenir.
- Kişi düzeyi planlama sınırları (N9 kalan pay): kişi kartında haftalık hedef saat, en çok saat, en
  az dinlenme, tercih edilen istasyon; kişi > rol > işletme önceliği; vardiya planı uyarıları ve öneri
  bunları kullanır.

**Ana dosyalar:** yeni `apps/api/src/ai/` (sağlayıcı arayüzü, araçlar, kural tabanlı yanıtlayıcı,
kredi defteri, MCP denetleyicisi), yeni `apps/api/src/workforce/shift-suggest.*` (ya da `planning/`
altında yeni dosya), `planning` servisi (kişi sınırları); web: yeni `components/assistant/`,
`pages/panel/ai/` (ayarlar, kredi, bağlantılar, rehber), `ShiftPlanPage.tsx`, `ShiftPlanExtras.tsx`,
`PlanningSettingsPage.tsx`, `person/` içinde planlama sınırı kartı.

**Ortak dosyalar:** `schema.prisma`, `app.module.ts`, `tenant-filter.ts`, `audit.ts`,
`privacy.service.ts`, `permissions.ts`, `role-templates.ts`, `modules.ts`, `pricing.ts`,
`notifications/preferences.ts` (kota uyarısı), `routes.tsx`, `PanelLayout.tsx` (asistan düğmesi
üst çubukta: 51'in kabuğuyla aynı bölge), `client.ts`, `types.ts`, `queries.ts`, `lib/permissions.ts`,
`lib/modules.ts`, `docs/ucretli-moduller.md`, `.env.example`, README.

**Göç öneki:** `20270127000500` (AI ayarı, kredi hareketi, konuşma ve mesaj, bağlı asistan jetonu,
kişi planlama sınırı, öneri uygulama kaydı).

**Bağımlılık:** 55 (okuma sürücüsünü AI sağlayıcısına bağlama), 51 (üst çubuk). Final listede G12
"sonra, Onur'un kararıyla" yazılı: bu paket özelliği kurar ama modül ve sağlayıcı varsayılan kapalı
kalır; açma kararı Onur'undur.

**Varsayılanlar**
- Yeni modül `AI` ("Yapay zekâ asistanı"), varsayılan kapalı, öneri fiyatı şube başı aylık ₺240,
  kategori "Bağlantılar ve yapay zekâ"; modülle her ay hesap başına 500 kredi gelir (`pricing.ts`
  içinde ayarlanabilir); ek kredi satın alma bu dalgada yok (harcama ve ödeme akışı değişmez).
  İzinler: `AI_USE` (Personel hariç bütün yönetici şablonları), `AI_MANAGE` (Hesap Sahibi).
- `AI_DRIVER=none` (varsayılan: yalnız kural tabanlı hazır sorular), `fake` (testler: araç
  sonuçlarından belirlenimci yanıt). Gerçek sağlayıcı yazılmaz; `docs/yapay-zeka-saglayici.md`.
  Kural tabanlı yanıt kredi harcamaz.
- Konuşmalar 90 gün saklanır, kişi kendi geçmişini siler; konuşma dışa aktarıma girer.
- MCP jetonu kişiye bağlıdır, en çok 90 gün geçerli, kapsamı kişinin o anki yetkisidir (yetki
  azalırsa jeton da azalır), yazma aracı yoktur. `@modelcontextprotocol/sdk` eklenmez.
- Vardiya önerisi `SHIFT_MANAGE` ile çekirdektir (modül istemez); taslak vardiyalar yayınlanmamış
  olarak yazılır, mevcut yayın akışı değişmez.
- Kişi sınırları işletme kuralını aşamaz, yalnız daraltır (en çok saat işletmeninkinden büyük
  girilemez).

---

### Faz 57: Cila 5 (küçük kısmi satırlar)

Bölüm 5'teki satırlar. Her biri tek ekran ya da tek uçta, birkaç saatlik iş; yeni modül ve izin yok.

**Ana dosyalar:** `pages/panel/ReceiptsPage.tsx` ve fiş listesi ucu, `sales/sales-depth.service.ts`
(`daysSide`, `tables`, `staff-matrix`), `pages/panel/sales-reports/`, `finance/finance-reports.service.ts`
ve `FinanceReportsPage.tsx`, `person/WorkTabs.tsx`, `finance/RecurringCostsPage.tsx` + yeni
`RecurringCostDetailPage.tsx`, `ModulesPage.tsx`, `modules.ts` (kategori alanı),
`FinanceSettingsPage.tsx` (arşiv adreste).

**Ortak dosyalar:** `routes.tsx` (sabit gider detay yolu), `modules.ts`, `lib/modules.ts`,
`types.ts`, `client.ts`, README.

**Göç öneki:** `20270127000600` (beklenmiyor; yalnız gerekirse).

**Bağımlılık:** modül kategorisi (bölüm 6.1). Başka pakete bağlı değil.

**Varsayılanlar**
- Modül kategorileri: "Satış ve müşteri" (SALES, POS_HUB, LOYALTY), "Personel" (BONUS), "Finans ve
  stok" (FINANCE, STOCK), "Bağlantılar ve yapay zekâ" (API_ACCESS, AI). `category` alanı zorunlu
  eklenir; cila indiğinde ana dalda olmayan modüller, inen paket tarafından kategori verilerek eklenir
  (tür denetimi bunu zorlar).
- Fire maliyeti günlük özete STOCK açıksa onaylı zayi kayıtlarının maliyetiyle girer; STOCK kapalıysa
  sütun "stok modülü kapalı" notuyla gizlenir.

## 5. Cila listesi (küçük düzeltmeler)

| satır | sayfa | yapılacak | büyüklük |
|---|---|---|---|
| 29 ve 305 | Şube günlük raporu / Günlük Şube Raporu | günlük özete stok zayisinin (fire) maliyeti; `wasteIncluded` gerçek değer alır; güne inince zayi satırları | küçük |
| 159 | Adisyonlar | fiş listesine masa, kişi sayısı, açılış ve kapanış saati sütunları (veri zaten alınıyor), sıralama ve Excel'e de girer | çok küçük |
| 250 | Kategorilere Göre Satış: Günler (N16) | "Günler yan yana" raporuna `groupBy=category` (ve ürün) satırları | küçük |
| 254 | Masa Raporları: Masa / Take Away | masa raporuna "Masasız" sekmesi ve satır listesi (satış türü süzgeci) | küçük |
| 263 | Personel Ürün Satış: ürün seçili | `staff-matrix` ve kalem dökümüne ürün çoklu seçimi süzgeci | küçük |
| 130 | Personel detayı › Shift Bilgileri | vardiyalar sekmesine ay takvimi (genel görünümdeki bileşen) ve "yeni mesai" (mevcut vardiya penceresi) | küçük-orta |
| 187 | Sabit Gider Detayı | `/panel/finans/sabit-maliyetler/:id`: tanım, ödeme takvimi, ödenmiş/bekleyen, belgeler, bağlı cari | küçük-orta |
| 288 | Ek Paketler: kategori süzgeci | modül kartlarında kategori ve adreste `?kategori=` süzgeci | çok küçük |
| 86 (POS satırının POS dışı payı) | Ödeme Yöntemleri: arşiv | finans ayarlarında arşiv görünümü adreste; satır POS-1'e kadar kısmi kalır | çok küçük |

Küçük olmayan kısmi satırlar ve paketleri: 26 (51), 44, 45, 46, 283 (54), 119, 182, 184 (55),
134 (56).

## 6. Paketler arası kurallar

### 6.1 "İkinci inen bağlar"

İki paketin birbirine küçük bir bağı varsa önce inen paket bağı kurmaz ve bunu belgesine yazar;
ikinci inen paket, iniş adımında ana dalı birleştirdikten sonra bağı kurar, testini yazar ve raporunda
söyler. Bu dalgadaki bağlar:

| bağ | birinci taraf | ikinci taraf | ikinci inenin işi |
|---|---|---|---|
| API yenilikleri sekmesi | 51 (sürüm notu, kapsam API) | 52 (API sayfası) | API sayfasına yenilikler sekmesi; kırıcı değişiklik e-postası yalnız API anahtarı olan hesaplara |
| Profil fotoğrafı | 53 (`/me/avatar`) | 54 (web hesap sayfası) | web profil sayfasına fotoğraf yükleme denetimi |
| Ayar dizini | 54 (`settingsIndex.ts`) | 51 (komut paleti) | palet sonuçlarına ayarlar |
| Belgeden okuma | 55 (`InvoiceReader`) | 56 (`AI` sağlayıcısı) | AI sağlayıcısını okuma sürücüsü olarak kaydetmek ve kredi düşmek |
| Destek bağlantısı | 54 (destek talebi) | 51 (yardım sayfası) | yardım sayfasından talep açma |
| Asistan düğmesi | 51 (üst çubuk) | 56 (asistan paneli) | düğmenin üst çubukta yeni düzene oturması |
| Modül kategorisi | 57 (`category` alanı) | 52, 55, 56 | kendi modülüne kategori |

### 6.2 Çakışma riskleri

- **Yüksek: `PanelLayout.tsx`.** 51 kabuğu yeniden düzenler (kırıntı, palet, nabız, rozetler); 52,
  54, 55, 56 menüye öğe ekler. Önlem: 51 `NAV_GROUPS` yapısını değiştirmez, yalnız yeni alanlar ekler
  (ör. `keywords`); diğerleri yalnız öğe ekler. Asistan düğmesi (56) ve hesap menüsü (54) üst
  çubuğa dokunur: 51'in üst çubuğu ayrı bileşene taşınacaksa bunu ilk commit'te yapar.
- **Orta: satış alımı (`sales/ingest.ts`, `sales/dto.ts`, `sales-writer.ts`).** 52 denetleyiciye kuru
  deneme, duraklatma ve olay yazımı ekler; 55 DTO'ya ve yazıcıya müşteri alanı ekler. Önlem: 52
  `sales-writer.ts`'e dokunmaz, 55 `ingest.ts` denetleyicisine dokunmaz; `dto.ts` yalnız ekleme.
- **Orta: `User` modeli ve kimlik yolu.** 53 fotoğraf alanı, 54 oturum ve e-posta değişimi ilişkisi
  ekler; 54 `auth.guard.ts` ve `token-verifier.ts`'i değiştirir. Önlem: 53 guard'a dokunmaz.
- **Orta: platform paneli.** 51 (sürüm notu) ve 54 (destek) aynı panele sayfa ekler. Önlem: ikisi de
  ayrı denetleyici dosyası açar, `platform.controller.ts` ve `PlatformPages.tsx`'e dokunmaz, yalnız
  `PlatformLayout.tsx` menüsüne ve `routes.tsx`'e ekler.
- **Orta: `overview/`.** 51 pano servisleri, 53 telefon ana ekranı. Önlem: ikisi de yeni dosya açar;
  `overview.service.ts` ve `overview.controller.ts` yalnız 51'de değişir.
- **Düşük-orta: tasarım kolu.** Pano sayfaları ve demo verisi tasarım kolunda; o kol küçük web
  PR'larını sık birleştiriyor. 51 kartları yeni dosyalarda yazar ve `OverviewPage.tsx`'e tek satır ekler.
- **Düşük: finans sayfaları.** 55 faturalar, 57 sabit maliyet ve rapor; dosyalar ayrı.
- **Düşük: modül ve fiyat kayıtları.** 52, 55, 56 `modules.ts`, `pricing.ts`, `lib/modules.ts`'e
  birer modül ekler; ekleme biçiminde, `birlestir.py` ile çözülür.
- **Her zamanki ekleme kayıtları:** `schema.prisma`, `app.module.ts`, `tenant-filter.ts`, `audit.ts`,
  `permissions.ts`, `role-templates.ts`, `notifications/preferences.ts`, `privacy.service.ts`,
  `routes.tsx`, `client.ts`, `types.ts`, `queries.ts`, `lib/permissions.ts`, `NotificationBell.tsx`,
  README, `.env.example`: altı paketin hepsi dokunur; kılavuzdaki kilitli iniş ve birleştirme
  yardımcıları yeterli.

### 6.3 Göç sırası

Göç önekleri paket numarasıyla artar (`20270127000000` ... `20270127000600`). Paketlerin tabloları
birbirinden bağımsızdır; `users` tablosuna 53 ve 54 farklı sütun ve tablo ekler. Paketler hangi
sırayla inerse insin her göç kendi başına uygulanabilir; hiçbir göç başka paketin tablosuna yabancı
anahtar vermez.

### 6.4 İniş sırası önerisi

Zorunlu değil; çakışmayı azaltmak için: 57 (küçük, kategori alanını erken getirir), 53, 52, 55,
56, 54, 51 (kabuk en son iner ve "ikinci inen" bağların çoğunu o kurar). İniş kilidi sırayı zaten
tek tek yürütür.

## 7. Bölümlerin karşılanma tablosu

**Pencere açığı özeti (POS dışı):** komut paleti 51 · yardım penceresi 51 (destek 54) · rehber
kutusu ve tur balonları 51 · ortak tarih aralığı seçici 51 · Yeni Destek Talebi 54 · Kardo
Loyalty'ye Abone Ol 55 · Kardo Asistan yan paneli, model seçimi, hazır sorular, geçmiş, belge ekleme 56
(mikrofon: bu dalgada yok, tarayıcı ses tanıma dış servise gider) · Modeller hakkında bilgi, Model
sırasını yönet, Eklentiyi seç 56 · Eşleştirme Ekle 55 · AI ile Kalemleri Oku 55 (sürücü 56) · WEGS
Filtreler 55 · Anahtar Oluştur 52 · "API anahtarıyla bağlan" ve bağlantı rehberleri 56 · Dil menüsü ve
Etkin Diller: N14, bu dalgada yok · Personel pencereleri (3.5): 41-44. fazlarda bitti.

**Kayıt türü açığı özeti (POS dışı, 13 tür):** AI ayarı, asistan konuşması, AI kredi hareketi,
bağlı asistan 56 · e-belge entegratör ayarı, gelen e-fatura, fatura satır eşleşmesi, sadakat
programı 55 · API istek ve yazma kaydı 52 · destek talebi 54 · yenilik 51 · kısmi olanlardan API
anahtarı 52, rehber ilerlemesi 51, işletme bilgileri ve ayarları 54, vardiya kuralları (kişi düzeyi)
56. Geri kalan kısmi ve eksik türler POS'a bağlıdır.

**İlişki kuralları:** aynen uyulacaklardan 1 ve 2 (55: gelen e-fatura taslakla girer, etki onayda);
14 (55: birim ve KDV grubu eşleşmede tek kaynaktan). Zayıf yanlardan 2 ve 3 (55), 12 ve 13 (54),
14 (51 ortak tarih bileşeni, 52 API sınırları), 17 (51). Diğer kurallar 47-50. fazlarda karşılandı
ya da POS'a bağlı.

## 8. Onur'un bilmesi gerekenler

- Bu dalgada üç yeni ücretli modül açılıyor: Veri API'si (52), Sadakat (55), Yapay zekâ asistanı
  (56). Hepsi varsayılan kapalı; fiyatlar öneridir (`BILLING_PRICING_JSON` ile değişir).
- Dış servis isteyen her parça (e-belge entegratörü, belge okuma, yapay zekâ sağlayıcısı, sadakat SMS'i,
  destek e-posta yanıtı) bağlantısız ve kapalı gelir; gerçek sağlayıcı seçilince yalnız bir sürücü
  sınıfı yazılır. Hiçbir pakette hesap açılmaz, ücret ödenmez.
- G12 asistan final listede "Onur'un kararıyla" duruyordu: kod kurulur ama açılmaz.
- Yerel kasa ajanı gerçek bir kasa markasına bağlanmaz (elimizde kasa veritabanı yok); klasör izleme
  ve deneme adaptörüyle gelir. İlk gerçek marka için bir kasa bilgisayarında deneme gerekir.
- N14 (arayüz dili) bilerek dışarıda bırakıldı.
