# Bağımsız denetim c: Loyalty, Raporlar, Anasayfa, tekil öğeler, destek, ⌘K, genel yapı

Kapsam: haritanın "Kardo Loyalty", "Raporlar" (26 + menü dışı), "Anasayfa", "Tekil üst öğeler", "Alt tekiller", "Destek ve yardım", "⌘K arama paleti", "Genel yapı" bölümleri; "Dikkat çeken yetenekler" ve "Menüde görünmeyen rotalar"dan bu alanlara düşenler. Ekip raporları: `loyalty.md`, `rapor.md`, `rapor-inceleme.md`, `kabuk.md`.

Yöntem: `kardo/ustunluk` dalında (ekip dalları birleşmiş, son commit `0a3ac796`) yalnız okuma ve arama. Her hüküm dosya ve satırla denetlendi. Kısaltmalar: `S` = `apps/api/src/sales/sales-depth.service.ts`, `P` = `apps/web/src/pages/panel/sales-reports/SalesReportPage.tsx`, `RC` = `apps/web/src/pages/panel/sales-reports/ReportComparison.tsx`. Diğer yollar `apps/` altındadır.

Önemli yapı notu: Bizde iki sadakat yığını var:
- Genel yığın: `api/src/loyalty/*` ve `/panel/sadakat/program|uyeler|hareketler|rapor`.
- Kasa yığını: `api/src/pos/pos-loyalty.controller.ts` ve `/panel/sadakat/kasa`.

Bazı yetenekler yalnız birinde var. Örneğin 1 yıl aralık sınırı yalnız kasa kayıtlarında, SMS doğrulaması yalnız genel yığında. Kardo'da bu tek ekran.

---

## 1. Kardo hâlâ önde (kodla kapanır)

En önemliden başlayarak:

| # | Kardo sayfası | Kardo'da olan | Bizde durum | Önerilen iş | Büyüklük |
|---|---|---|---|---|---|
| 1 | Loyalty › Cüzdan Ayarları | "E-posta doğrulaması zorunlu" gerçekten uygulanıyor; doğrulanmış/doğrulanmamış süzgeci anlamlı | `verifyEmail` yalnız JSON'a yazılıyor (`api/src/pos/pos-loyalty.controller.ts:35,126`), hiçbir yerde okunmuyor. `posWallet.verifiedAt` hiç doldurulmuyor, yalnız korunuyor ya da boşaltılıyor (`:152`). Bu yüzden "doğrulanmış" süzgeci (`:52,169`) her zaman boş döner. | E-postaya doğrulama bağlantısı gönderen uç yazılmalı; `verifiedAt` doldurulmalı. `verifyEmail` açıkken kampanya izni ve e-posta dışa aktarımı yalnız doğrulanmışlara açılmalı. | orta |
| 2 | Raporlar › Rapor Dosyaları + e-postayla rapor aboneliği (yetenek 19) | Arka planda XLSX üretimi ve dosya listesi (tür süzgeci, boyut, indir). Rapor aboneliği: alıcılar, özet önizleme, teslim kayıtları. | Arka plan dışa aktarma listesi yok. Rapor e-posta aboneliği yok (`digest`, `reportSubscription`, `cron` aramaları rapor için sonuç vermedi). | Haftalık/günlük özet e-postası: alıcı listesi, önizleme, teslim günlüğü. Büyük dışa aktarmalar için kuyruk ve "Rapor dosyaları" sayfası. | büyük |
| 3 | Anasayfa | Stok nabzı: satış / fire / ikram / personel tüketimi ayrımı, maliyet, "maliyet bilinmiyor" notu, kritik seviye uyarısı | Pano kartı yalnız stok değeri, kritik ürün, haftalık zayi ve eksik reçete gösteriyor (`web/src/pages/panel/pano/PanoSection.tsx:321-332`). Satış, ikram ve personel satırı yok. | Kartı dört satırlı tüketim kırılımına genişletmek: satış fiyatı ile tutar, reçeteli maliyet, bilinen kalem oranı. | orta |
| 4 | İkram ve Personel Tüketimi | Satış değeri ile reçete maliyeti yan yana; "N/M kalemin maliyeti biliniyor" kapsama göstergesi | İkram raporu (`treats`, `S:109`) liste fiyatıyla çalışıyor. Personel tüketiminde maliyet var (`api/src/pos/pos5-reports.service.ts:145`), kapsama göstergesi yok. | Tek raporda iki sekme; maliyet sütunu ve kapsama satırı. Ekip bunu bilerek stoka bırakmış. | orta |
| 5 | Personel Satış Raporu | Personel başına ortalama adisyon, ikram, zayi | `api/src/sales/sales-reports.service.ts:419` net, brüt, fiş, adet ve indirim veriyor; ortalama adisyon, ikram ve zayi yok. | Üç sütun eklemek. Veri mevcut kalem tablosundan çıkar. | küçük |
| 6 | Silinen Ürün Raporları | Personel × Gün matrisi; hücreden ilgili fiş satırlarına inme | Silinen raporu kişi, ürün ve sebep kırılımıyla var (`S:1600`); matris yok. | `matrix` altyapısına `dim=staff`, `bucket=day`, kaynak = silinen kalemler; hücre bağlantısı. | orta |
| 7 | Saatlik Satış | Eksen işletme gününe göre (05:00 → 04:00); Pay % sütunu | Saatler 00→23 dolduruluyor (`S:1047`); pay sütunu yok (`S:1157`). İş günü kuralı hesapta var. | `fill` işletme günü başlangıç saatinden dönmeli; pay % sütunu eklenmeli. | küçük |
| 8 | Satış Adetleri | Personel, cihaz ve kategori süzgeçleri çoklu seçimli; etkin süzgeç çipleri ve "Tümünü temizle"; artan/azalan anahtarı | Personel ve cihaz tek seçimli (`P:333,344`). Kategori bu raporda tek seçimli (`P:335`); API çoklu kabul ediyor (`S:261`). Çip ve "tümünü temizle" yok. | Çoklu seçim bileşeni ve ortak "etkin süzgeç çipleri" şeridi; bütün rapor sayfalarına yayılır. | orta |
| 9 | Ödeme Tipi Grafiği / Gelir & Gider | KDV tutarı KPI'ı. Gelir kaynakları ayrımı: POS tahsilatı, cari tahsilat, paket abonelik. | Ödeme matrisi var (`P:305-306`); KDV KPI'ı yok. Gelir-gider grafiği var (`web/src/pages/panel/finance/FinanceReportsPage.tsx:445-450,497`); gelir kaynağı kırılımı yok. | Ödeme grafiğine KDV kartı; gelir serisini kaynağa göre yığmak (cari tahsilat ayrı seri). | orta |
| 10 | Kanal Raporu | Salon / self servis / paket payı; paket platformlarında pazaryeri ↔ komisyonsuz ayrımı; günlük yığılmış kanal cirosu | Kanal kırılımı Kasa özetinde var (`S:95`). Platform raporunda komisyon ve net var (`api/src/pos/delivery/reports.ts:121-130`), "komisyonsuz" toplamı yok. Grafik gruplu, yığılmış değil (`RC`). | Tek kanal raporu sayfası; platform kartında iki toplam; `RC`'ye yığılmış çubuk seçeneği. | orta |
| 11 | Günlük Satışlar | Hücrede adet ve tutar birlikte; iki Excel çıktısı (gün başına sayfa / tek sayfa) | Matris hücresi tek ölçü gösteriyor (`S:1067`). Tek dışa aktarma var (`S:396`). | Çift ölçülü hücre; XLSX'te gün başına sayfa seçeneği. | küçük |
| 12 | Opsiyon / Seçim Grubu raporları | Zorunlu / Opsiyonel sekmeleri; Opsiyon Raporu tarihsiz yapı raporu | Raporlar var (`S:111-114`, `api/src/sales/option-reports.ts`), sekme yok; `option-groups` tarih istiyor (`S:114`). | Zorunlu/opsiyonel süzgeci; yapı raporunda tarih alanını gizlemek. | küçük |
| 13 | Masa Raporları | "Bugün" sütunu; açık fiş rozeti | Bugün yalnız kart olarak var (`S:~1490`); "Açık" düz metin. | Sütun ve rozet. | küçük |
| 14 | İndirim Raporları | Manuel indirim ayrı satır | Ad, sebep ve garson kırılımı var (`S:1707-1728`); manuel indirim ayrı satır değil. | "Elle indirim" satırını ayırmak. | küçük |
| 15 | Kasa Kapanış Giderleri | Açıklamaya göre dağılım | Kategoriye göre (`api/src/finance/finance-reports.service.ts:486-516`) | Açıklama kırılımı seçeneği. | küçük |
| 16 | Puan ile Satışlar | Müşteri sadakat puanıyla alınan ürünler raporu | "Puan" sekmesi personel puanından besleniyor (`api/src/pos/pos5-reports.service.ts:66-90`). Loyalty ürünleri sekmesi indirim tutarı veriyor; puanla alınan ürün listesi yok. | Sadakat harcama kalemlerinden ürün × adet × puan raporu. | küçük |
| 17 | Satış Grafikleri / tüm grafikler | Seri başına toplamlı lejant kartları; her grafikte görsel indirme | Lejantta yalnız ad var (`RC:71`). SVG indirme yalnız `RC`'de (`RC:31-34`); `BarChart` grafiklerinde indirme yok. PNG yok. | Ortak grafik başlığına PNG/SVG indirme; lejantta toplamlar. | küçük |
| 18 | Ciro (`/franchises/revenue-report`) | Ayrı "Şube Gelir Raporu" sayfası: servis, zayi sütunları, "Güncel · saat" tazelik rozeti, menüde tekil kısayol | `branches` raporu var (`S:794-843`); servis ücreti ve zayi sütunu yok, rozet yok. Menüde "Ciro" kısayolu yok. | İki sütun, tazelik rozeti, tekil menü kısayolu. | küçük |
| 19 | Anasayfa | İzinler kartı (bu haftanın onaylı izinleri + bekleyen talepler); doğum günleri; "Canlı · saat" rozeti; son muhasebe kayıtları | İzin kartı yok, yalnız "İzinli" durumu (`web/src/pages/panel/pano/TeamToday.tsx:56`). Doğum günü yok. Canlı rozet yok, 5 dk tazeleme var (`DailyOverview.tsx:298`). Muhasebe kartı doğrulanamadı; yalnız faturalar kartı var (`PanoSection.tsx:362`). | İzin kartı ve doğum günü satırı; tazelik zamanını gösteren canlı rozet. | küçük |
| 20 | Loyalty › Ayarlar | 12 hazır tema; Code 128 sembolojisi açıkça | 7 tema (`api/src/pos/pos-loyalty.controller.ts:32`, `web/src/design/tokens.ts`); kod biçimi yalnız `QR` / `BARCODE` (`api/src/loyalty/loyalty.dto.ts:29`), barkod çizilmiyor. Ekip raporu Kardo'yu "7 tema" diye yazmış; harita 12 diyor. | Beş tema daha; barkod türünü Code 128 diye sabitleyip kartta çizmek. | küçük |
| 21 | Loyalty uçları | Hesap dondurma; onaylı bakiye düzeltmesi (karar adımı); sahtecilik işaretleri ve incelemesi; seviye dağılımı; içgörüler | Dondurma yok, yalnız arşivleme (`api/src/loyalty/loyalty.controller.ts:66-74`). Düzeltme anında işliyor, onay yok (`loyalty.service.ts:607-618`). Sadakat sahtecilik işareti yok. Kademe yalnız gösterim (`api/src/pos/loyalty-products.ts:20-25`); dağılım raporu yok. | Dondurma durumu; eşik üstü düzeltmeye dört göz onayı; basit kural tabanlı işaretler (aynı kart kısa sürede çok harcama, gece işlemi, eşik üstü düzeltme); seviye dağılımı grafiği. | orta |
| 22 | Loyalty › Genel Bakış / Kurulum | Kurulum bitmeden yönlendiren boş durum; program özeti panosu; "Kurulumu sıfırla" sunucuda | Özet tek satır (`web/src/pages/panel/pos/PosLoyaltyProgramPage.tsx:117`). Yönlendirici boş durum yok. Sıfırlama yalnız istemci formunda (`:211`). Şema değişikliği engeli kaydetmeden sonra 409 hatasıyla görünüyor, önceden uyarı yok. | Boş durum kartı; özet KPI'ları (sadakat raporundan) kasa sayfasına; kaydetmeden önce "bakiyeli üye var" uyarısı. | küçük |
| 23 | Loyalty › Müşteriler | "Excel" dışa aktarma | Düğme "Excel" diyor ama CSV üretiyor (`PosLoyaltyRecords.tsx:149`, controller `:183-197`). Yalnız kartlar dışa aktarılıyor; adisyon ve hareketler yok. | Gerçek XLSX (rapor altyapısındaki üretici) ve diğer sekmelere dışa aktarma. | küçük |
| 24 | ⌘K paleti | Her sayfada tek satırlık açıklama; sonuçlar menü gruplarına göre başlıklı | İkinci satır grup adı (`web/src/components/shell/CommandPalette.tsx:94`). Bölümler: Sayfalar / Ayarlar / kayıt türleri / Eylemler. Açıklama alanı yok. | `NAV_GROUPS` öğelerine `desc` alanı; sonuçları menü grubuna göre başlıklamak. Metin işi büyük, kod işi küçük. | orta |
| 25 | Rehberler / rehber sistemi | Bölümler: Başlangıç, Anasayfa, Menü, Stok, Salon, POS ayarları, Sadakat, Abonelik ve paketler; neredeyse her sayfada tur | 19 tur, yaklaşık 17 yol, yalnız 16 `data-tour` çapası (`web/src/lib/guides.ts`). Bölümler Başlarken, Personel, Satış ve kasa, Cari ve stok, Yönetim. Anasayfa, menü, salon, POS ayarları, sadakat ve abonelik bölümleri yok. Sadakat turu düz metin, öğe vurgulamıyor (`PosLoyaltyProgramPage.tsx:21-30`). | Eksik bölümler için tur yazımı; sadakat turunu ortak `TourHost`a taşımak. Çip ve sunucu ilerlemesi hazır. | büyük (içerik) |
| 26 | Genel yapı › Dil | Panel 7 dilde; işletme ayarında varsayılan dil ve etkin diller | Yalnız menü ve kabuk için elle TR→EN sözlüğü (`web/src/pages/panel/panelLanguage.ts:3`). Yerelleştirme altyapısı yok; işletme dil ayarı yok (şemada alan yok). | Yerelleştirme altyapısı ve metinleri dışarı almak; önce İngilizce tam panel. | büyük |
| 27 | Genel yapı › yardım balonu | Sağ altta bağlama göre balon: "bu sayfayı göstereyim mi?", rehberler, panel turu, destek talebi | Üst çubuk yardım menüsünde hepsi var, bağlamlı "göstereyim mi?" önerisi hariç (`web/src/components/shell/TopBarTools.tsx:90-128`). | Turu olan sayfaya ilk girişte bir kerelik öneri balonu (erteleme bizde var). | küçük |
| 28 | Ek paket mağazası (yetenek 17) / Ayarlar › Abonelik | Kategori çipli 28 paket; AI kredisi satın alma; taksit | Pazar sayfası modül ve entegrasyon listesi; kategori açılır liste, çip değil (`web/src/pages/panel/market/MarketPage.tsx:62,91,169`). Kredi satın alma yok (`AiCreditsTab.tsx`). Taksit 1'e sabit (`api/src/billing/iyzico.ts:291,311`). | Çipli kategori; "kredi satın al" akışı; taksit seçeneği (ödeme sağlayıcısı destekliyor). | orta |
| 29 | Bildirimler | Toplu okundu ve toplu silme; ayrı bildirim sayfası | Zil açılır listesi ve "tümünü okundu" var (`web/src/components/NotificationBell.tsx:214,251`). Silme ucu yok, sayfa yok. | Silme ucu ve liste sayfası. | küçük |
| 30 | Destek talepleri | Talebi iptal etme; başlıkta sayı | Kapatma ve yeniden açma var (`api/src/support/support.controller.ts:90`), iptal ayrı değil; sayaç yok. | Bizim "kapat" yeterli; başlığa sayı eklemek. | küçük |
| 31 | Yenilikler | Sütunlu tablo (Yenilik, Tür, Modüller, Tarih) | Kart listesi (`web/src/pages/panel/help/ReleaseNotesPage.tsx:47`); arama, tür ve modül süzgeci var. | Tercih meselesi; istenirse tablo görünümü. | küçük |
| 32 | Menüde görünmeyen raporlar | Personel demografisi; şube satış adetleri (`franchise-sell-counts`); genel merkez ağı raporları: royalty, olağandışı ikram, personel-saat başı satış; ciro bütçeleri içe/dışa aktarma; franchise günlük rapor ve stok matrisi / kritik stok | Demografi yok. Şube satış adetleri ayrı yok (`branches` raporu ciro odaklı). Royalty, olağandışı ikram ve personel-saat başı satış yok. Hedefler var (`api/src/sales/targets.service.ts`), içe/dışa aktarma yok. Franchise günlük rapor ve matris yok. | Önce personel-saat başı satış (iş saati ve ciro verisi var) ve olağandışı ikram (eşik). Diğerleri çok şube müşterisi geldikçe. | orta-büyük |
| 33 | Raporlar › kısayollar | Kişinin kendi rapor kısayolları (`report_shortcuts`) | Sabit "Kısayollar" ızgarası (`PanoSection.tsx:46,81`), sabitleme yok | Rapor sayfasına "kısayola ekle" yıldızı. | küçük |

---

## 2. Kodla kapanmaz

- **Apple Wallet / Samsung Wallet kartı**: pass imzalama sertifikası (Apple Developer) ve Samsung Wallet ortaklığı gerekir. Bizde yalnız ayarlar, logo ve önizleme var; `pkpass` ya da imzalama kodu yok (arandı: `pkpass`, `passTypeIdentifier`, `wwdr`). Konuma yaklaşınca kilit ekranı bildirimi de pass'e bağlı. Bizdeki "konum" yalnız kart üstünde serbest metin (`api/src/pos/pos-loyalty.controller.ts:34`).
- **Yardım balonundaki WhatsApp destek hattı**: işletme hesabı ve numarası gerekir.
- **Mobil uygulama raporları** (`mobile-users-count-graphics`, `mobile-payment-statistics`, `mobile-ratings`, `mobile-package-subscriptions`, `mobile-reports`): müşteri mobil uygulaması olmadan anlamsız. Bizde böyle bir uygulama yok; uygulama kararı ürün kararıdır.
- **Yıl sonu abonelik kampanyası** (`/settings/subscription/year-end-campaign`, panodaki geri sayımlı teklif bandı): ticari teklif içeriği ve satış ekibi kararı gerekir. Bant bileşeni küçük bir iş, içerik değil.
- **Ek paket kataloğundaki 28 paketin karşılığı**: birçoğu (yazar kasa/ÖKC, paket platformları, e-belge sağlayıcıları) dış anlaşma ister. Mağaza ekranı kodla, paketler değil.
- **Video eğitimler** (`/tutorials`): video içeriği gerekir.

---

## 3. Ekip hükmü doğrulandı

**Loyalty**
- Ürünler raporu: kalem dağıtımı, iade düşümü, "Adisyon geneli" satırı (`api/src/pos/loyalty-records.ts:49-85`, controller `:208-211`).
- Tür ve durum süzgeci (`pos-loyalty.controller.ts:221-238`); adisyon tarih aralığı (`:240-264`).
- Sıralanabilir kart sütunları (`loyalty-records.ts:25-32`).
- İzinsiz üyenin e-postası CSV'ye yazılmıyor ve dışa aktarma denetim kaydına düşüyor (`loyalty-records.ts:101-113`, controller `:190`).
- Dört kurgu ve damga eşiği 2–100 (`api/src/loyalty/loyalty.dto.ts:19`).
- Bakiyeli üyede şema değişikliği 409 ile engelli (`loyalty.service.ts:234`).
- Kademe adları (`loyalty-products.ts:21`); süre dolumu (`loyalty.service.ts:250-253`).
- SMS kodu ile ödül doğrulama (`:519-561`); reddedilen kullanım kaydı (`tickets.service.ts:746`); bekleyen kullanımlar (`pos-loyalty.controller.ts:230-234`).
- Silinen üyenin anonimleşmesi (`loyalty.service.ts:471-485`); telefon özeti (`:383-389`); açık rıza zorunlu (`loyalty.dto.ts:48`).
- Cari hesapta QR ile yükleme (`api/src/pos/accounts.service.ts:167,218`).
- Sadakat raporunda geri gelme oranı, günlük ziyaret, en sık gelenler (`loyalty.service.ts:695-722`).
- Katılım sayfası (`web/src/pages/pos/LoyaltyJoinPage.tsx`).

**Rapor**
- Son 7/30 gün dönemi (`api/src/overview/period-range.ts`).
- Pano dağılım kartları rapor uçlarıyla besleniyor (`web/src/pages/panel/pano/PanoBreakdowns.tsx:131,165,201,204`).
- Son 60/90 gün kısayolları ve sınırı aşanın gizlenmesi (`web/src/lib/dateRange.ts`, `DateRangeField.tsx`).
- Süzgeç durumu adreste (`P:464`); Excel, CSV, PDF ve yazdır (`P:528-529`).
- Kategori A/B karşılaştırma (`S:1197,1213`) ve 10 gün karşılaştırma (`S:1299`); "aynı saate kadar" (`P:299`).
- Fiyat değişikliğinde 7 günlük adet etkisi (`S:1655`).
- Masa geçmişi (`S:1561`); masa bölüm grupları (`P:693-708`); paketsiz/masasız sekme (`P:548-557`).
- İki aylık takvim (`ReportCalendar.tsx:31`); iskelet yükleme (`P:566`).

**Kabuk**
- Açılır ve hatırlanan gruplar, alt başlıklar, süreli "Yeni" etiketi, simge şeridi, menü içi arama (`web/src/components/shell/NavMenu.tsx`, `web/src/lib/navMenu.ts:14,52,63,90-110`).
- Palette kayıt araması (`CommandPalette.tsx:97-102`) ve son açılanlar (`:91`).
- Rehber çipi (`PageGuideChip.tsx:17,31`); rehber ilerlemesi sunucuda (`api/src/guides/guides.controller.ts:24-42`).
- Destek talebine dosya eki (`api/src/support/support.controller.ts:6,96`).
- Yeniliklerde okunmamış rozeti (`ReleaseNotesBadge.tsx`); konum satırı (`ShellCrumbs.tsx`); renk modu.
- "Paketinizde yok" gösterimi (`PanelLayout.tsx:538-560`); e-posta doğrulama şeridi (`PanelLayout.tsx:139,704`).
- Personel indirimleri (`PosStaffWalletsPage.tsx`, rota `routes.tsx:557`); POS onay talepleri (`web/src/pages/pos/routes.tsx:54,66`).

---

## 4. Ekip hükmü yanlış ya da abartılı

| Ekip | Hüküm | Gerçek |
|---|---|---|
| loyalty | Cüzdan ayarları "Eşit" (e-posta doğrulaması zorunlu dahil) | Bayrak kaydediliyor ama hiçbir şey onu uygulamıyor. `verifiedAt` hiç dolmuyor, doğrulanmış süzgeci işe yaramaz (bkz. 1. bölüm, madde 1). Ayrıca Kardo 12 tema (harita), bizde 7. |
| loyalty | Kurulum "Eşit": Web/Apple/Samsung kanal seçimi | Bizde yalnız önizleme sekmeleri var (`PosLoyaltyProgramPage.tsx:180-181`); kanal seçilmiyor, kart üretilmiyor. "Kurulumu sıfırla" sunucuya gitmiyor (`:211`). |
| loyalty | "Excel'e aktarma: Biz" | Çıktı CSV, düğme "Excel" diyor; yalnız kart listesi. |
| loyalty | Genel bakış "Biz (ölçüler daha geniş)" | Geniş ölçüler başka sayfada (`/panel/sadakat/rapor`, genel yığın). Kasada sadakat sayfasında tek satır özet var, boş durum yok. Seviye dağılımı ve içgörü yok. |
| loyalty | Tarih aralığı "Biz (bir yıla kadar)" | Yalnız kasa kayıtlarında. Genel `/loyalty/report` ve `/transactions` aralığında üst sınır yok (`loyalty.service.ts:631-637`): tutarsızlık, aşırı sorgu riski. |
| loyalty | Rehber: "tamamlanma izlenmiyor, kabuk işi" | Altyapı sunucuda hazır (`guides.controller.ts`). Ama sadakat turu ortak sisteme bağlı değil, düz metin uyarı; vurgulama ve tamamlanma yok. |
| rapor | Stok nabzı "Eşit" | Kardo kartı satış / fire / ikram / personel ayrımı ve maliyet kapsaması veriyor. Bizimki stok değeri ve zayi. Kardo önde. |
| rapor | Saatlik Satış "Eşit" | 05:00 ekseni (ekip açık bırakmış) ve Pay % sütunu yok (`S:1047,1157`). Eşit değil. |
| rapor | Personel Satış "Eşit" | Ortalama adisyon, ikram ve zayi sütunları yok (`sales-reports.service.ts:419`). Kardo önde. |
| rapor | Kanal Raporu "Eşit" | Komisyonsuz toplam ve yığılmış günlük kanal grafiği yok; kanal payları tek sayfada değil. |
| rapor | Satış Adetleri "Biz" | Sütunlar evet, ama personel, cihaz ve kategori süzgeçleri tekli; çip ve "tümünü temizle" yok. Süzgeç tarafında Kardo önde. |
| rapor | Rapor Dosyaları "Biz (bekleme yok)" | Anında indirme iyi. Ama rapor e-posta aboneliği ve özet önizleme (yetenek 19) hiç ele alınmamış; bizde yok. |
| rapor | Ciro "Biz" | Önceki döneme göre değişim bizde artı. Servis ve zayi sütunu ile tazelik rozeti eksik; ayrı sayfa ve menü kısayolu yok. En iyi ihtimalle eşit. |
| kabuk | ⌘K "Biz" | Kayıt araması büyük artı. Sayfa açıklama satırı ve menü grubuna göre başlıklar yok; ekip bunu kendisi de not etmiş. Sayfa gezinmesinde Kardo hâlâ daha açıklayıcı. |
| kabuk | Rehberler "Eşit" | Bölüm ve kapsam dar: 19 tur, 16 çapa. Kardo'nun 8 bölümünden 5'i bizde yok (anasayfa, menü, salon, POS ayarları, sadakat, abonelik). |
| kabuk | Menü dili ve İngilizce "Biz" | Yalnız menü ve kabuk metni İngilizce; sayfa içerikleri Türkçe. Kardo'nun 7 dilli paneli ve işletme dil ayarı karşısında geride. |

---

## 5. Hiç bakılmamış Kardo sayfaları

Haritada olup hiçbir ekip ya da inceleme raporunda geçmeyenler (yalnız bu denetimin kapsamı):

- **Raporlar (menü dışı):**
  - `/reports/work-hours`, `/reports/day-offs`. Bizde karşılıkları var (`WorkingHoursPage.tsx`, `TimesheetPage.tsx`, `LeavesPanelPage.tsx`), ama kıyas yapılmamış.
  - `/reports/personnel-demographics`: bizde yok.
  - `franchise-sell-counts`, `staff-procurement`, `general-reports`, `user-stats`, `usage`.
  - `mobile-*` raporları (5 adet).
- **Genel merkez ve franchise:** `/franchises/daily-report`, `franchise-matrix`, `franchise-critical`, `/franchises/branch-overrides`; uç kataloğundaki `network_*` raporları; `revenue_budgets`; `report_subscriptions`; `report_shortcuts`.
- **Abonelik ve ayarlar** (kabuk alanında olduğu hâlde bakılmamış): `/settings/subscription/year-end-campaign`, `/settings/subscription/addons` (Ek Paketler), `/settings/subscription/ai-credits`, `/settings/subscription/saved-cards`. Ayrıca İşletme Bilgileri › Admin Erişimi: bizde süreli destek kodu var (`web/src/pages/panel/support/SupportAccess.tsx`, kayıt `api/src/platform/view.service.ts:58,86`); Kardo'nun kalıcı anahtarından güçlü olabilir, ama kıyaslanmamış.
- **İşletme Ayarları › Tercihler:** varsayılan dil ve etkin diller.
- **Destek ve iletişim:** `/suggestions`, `/feedback`, `/tutorials`, `/notifications` (sayfa olarak), `/changelog`, `forms/$formId`.
- **Diğer:** `/dashboard-old`, `/fast-control`, `/scheduled-tasks`.
- **Anasayfa uçları:** doğum günleri, son muhasebe kayıtları (`dashboard_birth_dates`, `dashboard_accountings`).

---

## Özet sayılar

- Kardo önde (kodla kapanır): **33 madde**. Büyük 3, orta 11, küçük 19 (orta-büyük olan 32. madde ortaya sayıldı).
- Kodla kapanmaz: **6**.
- Ekip hükmü yanlış ya da abartılı: **16**.
- Hiç bakılmamış sayfa ve uç kümesi: **8 başlık**, yaklaşık 30 rota.
