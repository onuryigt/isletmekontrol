# Bağımsız denetim: a

Kapsam: POS Ayarları (menü yönetimi sayfaları hariç), QR Menü, Entegrasyonlar, Kardo AI, Ayarlar (10 alt sayfa, İşletme Ayarları'ndaki 64 ayar dahil), Cari Hesap, Şikâyetler, POS Onay Talepleri; ayrıca "Dikkat çeken yetenekler" ve "Menüde görünmeyen rotalar" bölümlerinden bu alanlara düşenler.

Yöntem: `kardo/ustunluk` dalı (salon, cihaz, qr, ai, kabuk dalları birleşmiş; `git merge-base --is-ancestor` ile denetlendi). Kod yalnız okundu; derleme ve test koşulmadı. Dosya yolları `apps/` altına göredir.

## 1. Kardo hâlâ önde (kodla kapanır)

| Kardo sayfası | Kardo'da olan | Bizde durum | Önerilen iş | Büyüklük |
|---|---|---|---|---|
| Kardo AI ▸ Yapay Zekâ Bağlantısı, Ayarlar ▸ AI - MCP | Dış asistanın **yazma** yetenekleri (fatura taslağı, cari kart aç/güncelle, tahsilat kaydet, vardiya planla), "Son yazma işlemleri" günlüğü, ChatGPT/Claude için **OAuth onay ekranı** | Tüm araçlar salt okunur: `api/src/ai/mcp.ts:71` (`readOnlyHint: true`). Bağlantı elle kopyalanan süreli jetonla: `api/src/ai/connections.service.ts:156-180`. OAuth ucu ya da onay ekranı yok (arama: `oauth`, `consent`) | Taslak düzeyinde, onay isteyen yazma araçları (taslak fatura, cari hareket, vardiya taslağı) ve bunların panelde geri alınabilir günlüğü. Standart OAuth yetkilendirme akışı ile bağlayıcı listesinden tek tıkla bağlanma | büyük |
| Kardo Asistan (sağ panel) | Sesle soru, grafikli cevap, mesaj puanlama, model + **çaba** seçici, **faturadan taslak**, konu sekmeleri | `web/src/components/assistant/AssistantPanel.tsx`: belge ekleme ve yeniden dene var. Ses (`SpeechRecognition`), grafik, puanlama, çaba (`effort`), taslak üretimi yok (aramalar `api/src/ai`, `components/assistant`, `lib/ai.ts` içinde sonuçsuz) | Cevapta tablo/seri verisi dönen araçlar zaten var (`api/src/ai/tools.ts:184-236` `table`, `data`); bunları grafikle çizmek. Puanlama ve tarayıcı ses girişi. Fatura okuyucuyu (`finance/e-belge/ai-invoice-reader.ts`) asistandan taslak gider kaydına bağlamak | orta |
| Entegrasyonlar ▸ AI Ayarları | **Görev başına** model sırası (fatura okuma, asistan vb. için ayrı sıra) | Tek, genel `modelOrder`: `api/src/ai/ai.service.ts:50, 198, 268`. Kendi anahtarda tek model bütün işleri taşır (ekip raporu da söylüyor) | `modelOrder`'ı iş türüne göre sözlüğe çevirmek; yedek modele düşme sırası | küçük |
| Her sayfa ("Rehber · N dk"), Rehberler | Kapsamdaki her sayfada etkileşimli tur ve bitmemiş rehber uyarısı | Tur yalnız yaklaşık 17 rotada: `web/src/lib/guides.ts` (`tourForPath`, satır 301). Turu olmayan sayfada çip hiç çıkmaz: `web/src/components/shell/PageGuideChip.tsx:27`. Kapsamımdaki sayfalardan yalnız salonun turu var; POS ayarları, yazıcılar, fiş şablonu, numaratör, QR, AI, API, abonelik, cari, şikâyet sayfalarında yok | Kapsamdaki en az 15 sayfaya tur adımları yazmak (metin + seçici; video gerekmez) | orta |
| Şikâyetler | Yanıt şablonları, şikâyet ayarları, açıklamaya fotoğraf/PDF eki, 24 saat sonra genel merkeze devir | `api/src/pos/complaints/complaints.ts` (242 satır): şablon, ayar, ek yok (arama: `template`, `attach`, `setting`). Devir yok; yalnız "Süresi geçen" sekmesi (qr ekibi kabul ediyor) | Yanıt şablonu listesi, süre/sorumlu ayarı, mevcut dosya depolamasıyla ek, şube dışı yetkiliye (çok şubeli hesapta hesap yöneticisine) devir | orta |
| QR Menü ▸ Geri Bildirimler | Birden çok özel geri bildirim formu (ad, karşılama metni, sıralı sorular, etkin/pasif) | Sabit form (`PosQrFeedback`, `api/prisma/schema.prisma:9574`); qr ekibi "Kardo" diye bıraktı | Form ve soru tablosu, misafir menüsünde dinamik sorular, raporda soru bazlı ortalama | orta |
| QR Menü ▸ QR Ayarları / Menüler | Siparişte ad zorunluluğu, özel menü adresi (slug), ürün başına saat aralığı, basılı menü PDF'i, çoklu QR menü | `api/src/pos/qr/*` ve `web/src/pages/pos/delivery/*` içinde `slug`, ad zorunluluğu, saat aralığı yok. `api/src/pos/qr/menu.ts:77` PDF'i masa QR kodu PDF'i, menü PDF'i değil | Önce küçükler: ad zorunluluğu, slug, ürün başına görünme saati, menü PDF'i. Çoklu menü katalogla çakışmadan "menü görünümü" (filtre) olarak | orta |
| Entegrasyonlar ▸ Paket Siparişler | Tüm zamanlar, kaynak, sipariş durumu, kurye durumu süzgeçli **geçmiş sipariş listesi**; istatistik, kurye çağırma, ödeme atama | `web/src/pages/pos/delivery/DeliveryPanel.tsx:90-130`: yalnız "bugün ve açık siparişler" sekmeleri + tarih aralıklı toplu kanal raporu/CSV. Geçmiş siparişleri tek tek süzüp açan liste yok. ai ekibi "değerlendirilmedi" demiş | Sunucu sayfalamalı geçmiş sipariş listesi (kaynak, durum, kurye durumu, tarih, arama) ve satırdan ayrıntı | orta |
| Entegrasyonlar ▸ WEGS Ayarları | Anahtar + bağlantı testi, "kapalı adisyonları saatte bir aktar", ödeme yöntemi → WEGS tipi → kasa/banka eşleme tablosu | Ayar ekranı ve eşleme tablosu yok; aktarım yalnız deneme sürücüsünde (`api/src/pos/edocument/drivers.ts:86-94`) | Eşleme tablosu ve zamanlanmış aktarım işi kodla yapılabilir; gerçek gönderim kodla kapanmaz (2. bölüm) | orta |
| Menü dışı: anlaşmalı şirketler (`contracted_companies`) | Kurumsal yemek / anlaşmalı firma hesabı: kullanıcılar, sürümler, kullanım, iletişim kişileri | Yok (arama: `contracted`, `anlaşmalı`, `kurumsal yemek`) | Cari hesap üstüne şirket + çalışan kartı, aylık kullanım ve limit | orta |
| Ayarlar ▸ API | Yazma olayları günlüğü, API değişiklik günlüğü, kredi/kontör bakiyesi | Anahtar oluştur/iptal/arşiv, kullanım, istek günlüğü, hız sınırı var (`api/src/api-access/api-access.service.ts`). Herkese açık API'de 8 okuma, 1 yazma ucu (`api/src/api-access/v1.controller.ts`). Değişiklik günlüğü yok (arama: `changelog`, `deprecat`) | API değişiklik günlüğü sayfası; yazma uçları eklendikçe yazma olayları sekmesi | küçük |
| Ayarlar ▸ İşletme Ayarları ▸ Ödeme | "Cari ödemeler ve ikramlar ortalamaya katılmasın", işletme düzeyinde "POS entegrasyon tipi" | Bulunamadı (arama: `excludeFromAverage`, `ortalama`, `integrationType`) | Rapor ortalamalarında hariç tutma anahtarı | küçük |
| Ayarlar ▸ İşletme Ayarları ▸ Genel | Personel ücretsiz ekstra alamaz; POS cihazı kontrolü; satışta stok düşümünü aç/kapa; mutfak ekranında ürünleri ayrı göster | Doğrulanamadı: anahtar bulunamadı (aramalar: `freeExtra`, `deviceCheck`, `stockOnSale`, `separateItems`). Terminal eşleme zaten tanımsız cihazı dışarıda tutuyor olabilir; satır içi kanıt yok | Dört anahtarı tek tek karara bağlamak: gereksizse ayar sayfasında "bizde neden yok" notu, gerekliyse anahtar | küçük |
| Ayarlar ▸ İşletme Bilgileri | Vergi levhası dosyası yükleme | Vergi no, vergi dairesi, ünvan, şirket türü, adres, il/ilçe var (`api/src/businesses/dto.ts:13-44`); levha dosyası yok (arama: `certificate`, `levha`) | Mevcut dosya depolamasıyla tek dosya alanı | küçük |
| Ayarlar ▸ Abonelik | Taksit, checkout önizlemesi | Faturalar, kayıtlı kart, ek paket mağazası (kategori + arama) var (`web/src/pages/panel/BillingPage.tsx`, `market/MarketPage.tsx`); taksit bulunamadı | Ödeme sağlayıcısının taksit seçeneklerini önizlemede göstermek | küçük |
| ⌘K paleti | Her sayfanın altında tek satırlık açıklama | Yok (kabuk ekibi kabul ediyor) | `NAV_GROUPS` öğelerine `description` alanı | küçük |

## 2. Kodla kapanmaz

- **Yemek platformlarına doğrudan bağlantı (Getir, Yemeksepeti, Trendyol, Migros, Fuudy, Delivery Hero):** üretimde doğrudan sürücü yok. Sahte sağlayıcı yalnız üretim dışında çalışır (`api/src/pos/delivery/drivers.ts:64-66, 157-160`); üretimde tek yol, platforma özgü dönüştürücüyü yazacak yetkili bir iş ortağının köprüsü (`api/src/pos/delivery/drivers.ts:138-150`, `api/src/pos/delivery/BRIDGE.md`). Platform iş ortaklığı ve anahtarları gerekir. Hiçbir ekip raporu bunu yazmıyor; "paket servis bizde var" denirken bu ayrım bilinmeli.
- **Kurye entegrasyonları (Hesap Kurye, MaxiJet):** her zaman sahte sağlayıcı (`drivers.ts:153`). Dış hesap gerekir.
- **E-belge (e-Arşiv, e-Fatura, e-Adisyon) düzenleme ve Paraşüt / WeFact / WEGS aktarımı:** üretimde kapalı; yalnız deneme sürücüsü (`api/src/pos/edocument/drivers.ts:86-94`). Gelen e-fatura sağlayıcısı da yalnız `none` ya da `fake` (`api/src/finance/e-belge/einvoice-provider.ts:77-78`). Özel entegratör ya da muhasebe yazılımı hesabı gerekir. DIA ve Qapera için kod hiç yok.
- **Telefon siparişinde arayan numara (santral):** sürücü yalnız sahte (`drivers.ts`, `incomingCall`). Santral cihazı ya da hizmeti gerekir.
- **QR ile hesap ödeme ve "QR ödeme ücretsiz kodları":** sanal POS hesabı gerekir. Yazılım tarafı (sepet → ödeme sayfası) kodla yapılabilir, ama ödeme sağlayıcısı olmadan anlamsız. Sanal POS kodu bizde yalnız abonelik tahsilatında var.
- **Kendi yapay zekâ anahtarının gerçek sağlayıcıyla sınanması:** ai ekibi istekleri sahte taşıyıcıyla sınadı; gerçek anahtarla doğrulanmadı.
- **ÖKC / TSM (yazar kasa) yapılandırması:** bizde `PosFiscalPage.tsx`, Hugin bulut ve GMP3 yerel sürücüsü var (`api/src/pos/edocument/hugin-cloud.ts`, `gmp3-local.ts`); gerçek cihazla doğrulama gerekir.
- **Yardım balonundaki WhatsApp bağlantısı:** işletme hesabı gerekir.
- **Video rehberler:** içerik işi. Etkileşimli turlar ise kodla kapanır (1. bölüm).

## 3. Ekip hükmü doğrulandı

- **salon:** Kroki tasarımcısı ve ızgara hazır boyutları `web/src/lib/posFloor.ts:317`, `web/src/pages/panel/pos/FloorDesigner.tsx:47`; panel adres defteri `web/src/pages/pos/delivery/PanelAddressBook.tsx` mevcut. Renk kuralları katman birleştirmesi `web/src/pages/panel/pos/settingsLayers.ts`.
- **cihaz:** Numaratörde 3:1 karşıtlık denetimi `api/src/pos/kitchen/board-look.ts:44, 63-64`, logodan renk önerisi `web/src/lib/boardLook.ts:100`. Fiş şablonu türleri (adisyon, mutfak, rapor) `api/src/pos/printing/receipt-blocks.ts`. Slaytta tarih aralığı `api/src/pos/printing/slides.controller.ts:42-43`. Uzaktan onayda anlık bildirim ve süre dolunca imzalı SMS bağlantısı `api/src/pos/remote-approval.service.ts:195, 343-364`.
- **qr:** Şikâyet modülü `api/src/pos/complaints/*`; kapatma onayı, kritik ve gıda güvenliği durumları (`AWAITING_CLOSURE`, `CRITICAL`, `FOOD_SAFETY`). Kalori, konum doğrulaması, Wi-Fi, Google yorum bağlantısı `web/src/pages/pos/delivery/Settings.tsx`, `api/src/pos/qr/menu.ts`.
- **ai:** Dört sağlayıcı `api/src/ai/own-key/providers.ts:17`. Fatura satır eşleşmesi `api/src/finance/line-matches*.ts`. MCP bağlantısı süreli, iptal edilebilir jeton (`connections.service.ts:56-57, 156-180`).
- **kabuk:** "Yeni" etiketinin kendiliğinden kalkması `web/src/lib/navMenu.ts:16, 52`; rehber çipi `web/src/components/shell/PageGuideChip.tsx`; paletteki son açılanlar `CommandPalette.tsx`.
- **Hiçbir ekibin bakmadığı ama bizim önde olduğumuz yerler (denetimde doğrulandı):**
  - POS genel ayarları katmanlı (işletme → profil → terminal) ve Kardo'nun genel bölümünün çoğunu karşılıyor (`api/src/pos/settings.ts:44-132`). 8 dil var, Kardo'da 7 (`settings.ts:39`). Yazdırma ayarlarının 15'i de var, üstüne fazlası (`api/src/pos/printing/print-settings.ts:11-75`: tartı, marş ve marş adları, zil numarası kipi, müşteri ekranında adisyon, kopya sayısı, yedek yazıcı).
  - Servis ücretinde kişi başı tip, sipariş türü kapsamı; izinli indirim oranları; yalnız tanımlı indirimler (`api/src/pos/ops.dto.ts:64-69`). Not zorunluluğunda Kardo'nun 5'ine ek olarak adisyon iptali (`settings.ts:100-105`).
  - POS onaylarında Kardo'nun 7 işlemine ek iade, ödeme düzenleme, yeniden açma (`api/src/pos/ops-policy.ts:17`) ve rol limitleri.
  - Personel rolleri: 7 hazır şablon ve yetki düzenleme (`web/src/pages/pos/rolePresets.ts:5-13`); Kardo'da rol penceresi yalnız ad alıyor.
  - Cari hesapta kredi limiti, kalan limit ve vade (`api/src/pos/accounts.service.ts:96-143`).
  - Destek erişimi: sahibin verdiği tek kullanımlık kodla en çok 60 dakikalık, salt okunur, her isteği kayıtlı oturum (`api/src/platform/view.service.ts:1-12`). Kardo'daki yalın "Admin Erişimi" anahtarından sıkı.

## 4. Ekip hükmü yanlış ya da abartılı

- **ai, "`/kardo-ai/mcp`: Biz (yalnız okuma)":** abartılı. Salt okuma güvenli bir tercih ama yetenek değil. Kardo yazma işlemleri, yazma günlüğü ve OAuth onay ekranı sunuyor; bizde üçü de yok (`mcp.ts:71`, `connections.service.ts`).
- **ai, "`/kardo-ai/asistan`: Eşit ya da biz":** abartılı. Sesle soru, grafikli cevap, puanlama, çaba seçici ve faturadan taslak yok (1. bölüm).
- **ai, "WEGS e-belge aktarım sürücüsü var (`pos/edocument/drivers.ts`)":** yanıltıcı. Sürücü yalnız deneme verisi üretir ve üretimde kapalıdır (`drivers.ts:84-94`); gerçek WEGS, Paraşüt ya da WeFact gönderimi yok.
- **kabuk, "Sayfa başı Rehber · 2 dk: Eşit":** abartılı. Çip yalnız turu olan yaklaşık 17 rotada çıkıyor (`PageGuideChip.tsx:27`, `lib/guides.ts`); Kardo'da her sayfada var.
- **kabuk, "Ayarlar (`/settings` + 10 alt sayfa): Eşit":** abartılı. Kardo'nun tek akordeondaki 64 ayarı bizde en az beş ayrı sayfaya dağılmış (`PosSettingsPage`, `PosPrintSettingsPage`, `PosOpsRulesPage`, `ReminderSettingsPage`, `BillingPage`). Karşılıklar büyük ölçüde var, ama "tek merkez" denkliği yok; ayar araması bunu kısmen dengeliyor.
- **qr, "24 saat sonra genel merkeze devir: Eşit":** abartılı. Devir yok; yalnız süresi geçen sekmesi ve işaret var. Ekip raporunun kendi notu da bunu söylüyor, ama hüküm sütunu "Eşit".

## 5. Hiç bakılmamış Kardo sayfaları

Ekip raporlarında (salon, cihaz, qr, ai, kabuk ve diğer alan raporları; denetim dosyaları hariç) hiç geçmeyen ya da yalnız menü listesinde adı geçen, kapsamımdaki sayfalar:

- Ayarlar ▸ İşletme Bilgileri, İşletme Ayarları (64 ayar), POS Onayları (kural ayarı; yalnız talep sayfasına bakılmış), Abonelik, Ek Abonelikler, Kayıtlı Kartlar, AI Kredisi, API (`/settings/api`).
- Cari Hesap (`/customers`): yalnız başka raporlarda dolaylı anılıyor; sayfa karşılaştırması yok.
- Entegrasyonlar ▸ Paket Siparişler (ai ekibi "değerlendirilmedi" dedi), menü dışı `/integrations/delivery-settings`, Paraşüt, WeFact, Qapera, DIA, e-Adisyon ayarları.
- Menü dışı POS rotaları: `/pos-settings/pos-devices`, `/pos-settings/mobile-menu`, `/pos-settings/tsm-configs` (ÖKC yalnız salon raporunda adı geçiyor).
- `/oauth/consent` (MCP onay ekranı), `/wifi-passwords`, anlaşmalı şirketler, `/payments` (mobil ödeme iade/iptal), `/scheduled-tasks`, `/account/security`, `/settings/subscription/year-end-campaign`.

Denetimde bunların çoğuna bakıldı; sonuçlar 1–3. bölümlerde.
