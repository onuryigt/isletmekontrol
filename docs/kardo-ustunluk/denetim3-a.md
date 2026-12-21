# Üçüncü denetim: a
Kapsam: POS Ayarları (menü yönetimi sayfaları hariç), QR Menü, Entegrasyonlar, Kardo AI, Ayarlar (10 alt sayfa, İşletme Ayarları dahil), Cari Hesap, Şikâyetler, POS Onay Talepleri; "Dikkat çeken yetenekler" ve "Menüde görünmeyen rotalar" bölümlerinden bu alanlara düşenler (satır numaraları `denetim2-a.md` ile aynı).   Bakılan uç: `aa4bc641` (dal `kardo/ustunluk`)

Yöntem: Kardo tarafı yalnız `00-rea-harita.md`. Bizim taraf `~/Projects/isletmekontrol-wt/ustun` çalışma kopyası; yalnız `grep`, dosya okuma, `git log`. Derleme, test, sunucu yok. Ekip raporları (`s-ai`, `s-dil`, `s-satis`, `s-rehber`, `k-kredi`, `k-cihaz`, `k-iletisim`, `k-mobil`) yalnız ipucu olarak kullanıldı; her yeni hüküm dosya açılarak, ucun denetleyiciye ve ekranın sayfaya bağlı olduğu görülerek verildi. Yollar `apps/` altına göredir. İkinci denetimde kanıtı verilen ve bu turda değişmeyen satırlarda dosyaların hâlâ var olduğu tek tek denetlendi (35 dosya, hepsi yerinde); bu satırlarda kanıt ikinci denetimdekiyle aynı bırakıldı.

## Satır satır karşılaştırma

### POS Ayarları (menü yönetimi hariç)

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 1 | Bölümler / Masalar | Ad, satır × sütun ızgara, toplu masa | Serbest kroki + ızgara (`web/src/lib/posFloor.ts`, `web/src/pages/panel/pos/FloorDesigner.tsx`) | Biz | Biz |
| 2 | Masa Renkleri | Renk + süre | Dakika/renk kuralları, önizleme, katman (`web/src/pages/panel/pos/ColorRulesEditor.tsx`) | Biz | Biz |
| 3 | Kampanyalar | Başlık, tarih, saat, kalemler | Tek promosyon motoru, koşullar, kupon, öncelik, "neden uygulandı" (`api/src/pos/promotions.ts`) | Biz | Biz |
| 4 | Happy Hour | Yüzde/tutar, haftalık program | Aynı motor, gece yarısını aşan aralık (`promotions.ts`) | Biz | Biz |
| 5 | Süreli İndirimler | Tarih-saat aralığı | Aynı motor + sipariş türü/şube/müşteri koşulu (`promotions.ts`) | Biz | Biz |
| 6 | İndirim Türleri | Ad, yüzde/birim, miktar | Üst sınır, açıklama zorunluluğu, rol kısıtı, arşiv (`web/src/pages/panel/pos/OpsLists.tsx`) | Biz | Biz |
| 7 | Ödeme Yöntemleri | Tip, rapor türü, fiş, çekmece, para üstü | Hepsi + bahşiş, kısayol, kapanış kalemi (`PosPaymentMethodsPage.tsx`) | Biz | Biz |
| 8 | Paket Servis Adresleri | Liste, XLSX indir, yeni müşteri | XLSX indir ve yükle (`web/src/pages/pos/delivery/PanelAddressBook.tsx`) | Biz | Biz |
| 9 | Ön Tanımlı Notlar | Tek alan Not | Hazır notlar sekmesi (`web/src/pages/panel/pos/PosOptionsPage.tsx:67, 754, 802`) | Eşit | Eşit |
| 10 | Tanımlı Cihazlar (+ `pos-devices`) | Cihaz listesi | Terminaller, PIN, zorunlu eşleme (`PosTerminalsPage.tsx`) | Biz | Biz |
| 11 | Yazıcılar | Türler, bağlantı, sütun, varsayılan | Aynı + mutfak ekranı, bulut, kopya, kuyruk (`api/src/pos/printing/printers.dto.ts`) | Biz | Biz |
| 12 | Numaratör Ekranları | Tema, logo, logodan renk, **7 ses**, rozet, paket gösterimi, jeton | 10 ses (`api/src/pos/kitchen/board-look.ts:14`; desenler tarayıcıda `web/src/lib/boardLook.ts:161`), pano başına ses düzeyi ve tekrar (`board-look.ts:17-18`), pano başına logo yükle/kaldır (`api/src/pos/kitchen/kitchen.controller.ts:202, 212, 234`), jeton yenileme (`kitchen.controller.ts:191`), 3:1 karşıtlık denetimi ve logodan renk (ikinci denetimden) | Biz (10 ses, ses düzeyi/tekrar, karşıtlık denetimi) | Eşit |
| 13 | Fiş Şablonları | 3 tür, blok, önizleme, çoğalt | 6 tür, sürüm geçmişi ve geri yükleme (`api/src/pos/printing/templates.controller.ts:88-91`) | Biz | Biz |
| 14 | Arka Ekran Slider (+ kiosk) | Önizleme, tür, süre; ayrı `kiosk_sliders` | Tarih aralıklı slayt; slayta "gösterilen ekran" alanı (`api/src/pos/printing/slides.controller.ts:45`), kiosk menüsü kendi slaytlarını döndürür, tükenen ürün kartı gizlenir (`api/src/pos/qr/qr.service.ts:190-192`) | Biz | Biz |
| 15 | `/pos-settings/mobile-menu` | Kardo'da boş açıldı | "QR ve mobil menü" (`posNav.tsx`) | Eşit (Kardo tarafı görülemedi) | Eşit |
| 16 | `/pos-settings/tsm-configs` | ÖKC yapılandırması | Hugin bulut, GMP3 sürücüsü (`api/src/pos/edocument/hugin-cloud.ts`, `gmp3-local.ts`) | Eşit (gerçek cihazla doğrulanmadı) | Eşit |

### QR Menü

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 17 | Menüler | Yayınla, logo/kapak, PDF, şablondan içe aktar | Canlı menü, görünümler, slug, ürün saati, PDF, Excel içe aktarma (`api/src/pos/qr/menu-admin.ts`, `menu-slug.ts`, `menu-print.ts`); içe aktarmada artık açıklama sütunu da var (s-satis 5) | Biz | Biz |
| 18 | Geri Bildirimler | Çoklu form, etkin/pasif, görüldü | Formlar, soru bazlı rapor, olumsuz yorumdan şikâyet (`api/src/pos/qr/feedback-forms*.ts`) | Biz | Biz |
| 19 | QR Ayarları | Ayarlar | Ad zorunluluğu, Wi-Fi, konum doğrulaması (`web/src/pages/pos/delivery/Settings.tsx`) | Biz | Biz |
| 20 | QR Raporları | Tıklama, saatlik | + masa doluluğu, baktı-almadı oranı (`web/src/pages/pos/delivery/types.ts`) | Biz | Biz |
| 21 | QR ile ödeme, "QR ödeme ücretsiz kodları" | Var | Misafir QR menüsünde ödeme yok (`pages/pos/delivery` ve `pages/site`'ta ödeme akışı yok). Yalnız sadakat üyesinin uygulamadan siparişinde "uygulamadan öde" seçeneği var, sahte sağlayıcıyla (`api/src/mobile-app/mobile-app.dto.ts:93`, `mobile-pay.ts:17`) | Kardo (kodla kapanmaz) | Kardo (kodla kapanmaz) |
| 22 | Masa QR üretimi | SVG, toplu indir | Toplu masa QR PDF'i (`api/src/pos/qr/menu.ts:72-77`, `web/src/pages/pos/delivery/Settings.tsx:299`); SVG yok | Eşit | Eşit |

### Entegrasyonlar

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 23 | AI Ayarları | 4 sağlayıcı, bağlantı testi, görev başına model sırası, kredi ↔ kendi anahtar | 4 sağlayıcı (`api/src/ai/own-key/providers.ts`), platformda görev sırası; kendi anahtarda artık görev başına model (`api/src/ai/own-key/own-keys.service.ts:53, 62`, ekranda `web/src/pages/panel/ai/OwnKeysCard.tsx:178`), düşünme çabası belgeli alana gidiyor (`api/src/ai/own-key/effort.ts:9-16, 75`) | Eşit | Eşit |
| 24 | WEGS Ayarları | Gerçek gönderim | Ekran, eşleme, zamanlanmış iş, sahte sürücü; `liveDrivers: []` (`api/src/pos/accounting/accounting.service.ts:146`) | Kardo (kodla kapanmaz) | Kardo (kodla kapanmaz) |
| 25 | Fatura Satır Eşleşmeleri | Ara, eşleştir | `api/src/finance/line-matches*.ts` | Eşit | Eşit |
| 26 | Paket Siparişler (ekran) | Süzgeç, istatistik, kurye çağırma, ödeme atama | Geçmiş, süzgeç, Excel, kilitli ödeme düzeltme (`api/src/pos/delivery/order-history.ts`), kurye çağırma (`orders.service.ts`) | Biz (ekran; sipariş üretimde yalnız elle/QR'dan gelir) | Biz |
| 27 | Platform yapılandırmaları | Canlı bağlantı | Sahte sürücü yalnız üretim dışında (`api/src/pos/delivery/drivers.ts:65`), kurye hep sahte (`drivers.ts:160`) | Kardo (kodla kapanmaz) | Kardo (kodla kapanmaz) |
| 28 | Paraşüt, WeFact, DIA, Qapera, e-Adisyon | Ayar ve gönderim | Paraşüt/WeFact seçilebilir, gönderim yok (`accounting.service.ts:146`); DIA, Qapera kodu yok | Kardo (kodla kapanmaz) | Kardo (kodla kapanmaz) |
| 29 | `/integrations/delivery-settings` | Teslimat ayarları | "Teslimat ayarları", "Kanal fiyatları" (`posNav.tsx`) | Eşit | Eşit |

### Kardo AI

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 30 | Kardo Asistan | Konu sekmeleri, faturadan taslak, grafik, ses, puan, model · çaba | Konu sekmeleri + arşiv + yeniden adlandırma (`web/src/components/assistant/AssistantPanel.tsx:301, 306`, `PATCH ai/conversations/:id` `api/src/ai/ai.controller.ts:57`, `api/src/ai/topics.ts`); sohbete fotoğraf/PDF yükleyip fatura taslağı (`POST ai/invoice-draft` `ai.controller.ts:64`, `invoice-draft.service.ts`, panelde `AssistantPanel.tsx:412-417`); taslak yazma günlüğüne geri alınabilir kayıt olarak düşer, tedarikçi yoksa okunan adla cari açılır; ses, grafik, puan (ikinci denetimden); model ve "Yanıt ayrıntısı" seçici (`AssistantPanel.tsx:464, 754`) | Biz (geri alınabilir taslak + kendiliğinden cari kartı, arama + konu + arşiv birlikte). Not: platform kredisiyle çalışan sağlayıcı yalnız `none`/`fake` (`api/src/ai/provider.ts:11-20, 189`); gerçek model yalnız hesabın kendi anahtarıyla | Kardo |
| 31 | Yapay Zekâ Bağlantısı (MCP) | Yazma araçları, son işlemler, bağlı asistanlar | Altı yazma aracı (`api/src/ai/write-tools.ts`), onay/ret/geri alma, önce→sonra (`write-actions.controller.ts`) | Biz | Biz |
| 32 | `/oauth/consent` | Onay ekranı | `/baglan/yapay-zeka`, `api/src/ai/oauth*.ts` | Eşit (gerçek bağlayıcıyla denenmedi) | Eşit |

### Ayarlar

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 33 | İşletme Bilgileri (+ Admin Erişimi) | Logo, saatler, vergi, levha, admin anahtarı | Hepsi; destek erişimi tek kullanımlık kod, 60 dk, salt okunur (`api/src/platform/view.service.ts`) | Biz | Biz |
| 34 | İşletme Ayarları ▸ Tercihler | Varsayılan dil, 7 etkin dil (panel) | 7 dil altyapısı (`api/src/accounts/languages.ts:6`), işletme varsayılanı + açık diller + kişinin dili (`api/src/accounts/languages.controller.ts:30`), üst çubukta dil menüsü (`web/src/components/shell/LanguageMenu.tsx`), sözlükler `web/src/i18n/locales/{en,de,fr,es,ru,ar}.ts`, Arapçada sağdan sola (`web/src/i18n/rtl.ts`). Kabuk, menü, ⌘K ve ortak bileşenler çevrili; **sayfa gövdeleri (~22.800 metin) Türkçe**, tarih/sayı biçimi `tr-TR` (`docs/.../s-dil.md` ikinci aşama) | Kardo (kodla kapanır), bekleyen teslim (panel dili ikinci aşama) | Kardo |
| 35 | İşletme Ayarları ▸ Genel (32) | 32 anahtar | Karşılıklar `api/src/pos/settings.ts`, `print-settings.ts`; işletme → profil → terminal katmanı | Biz | Biz |
| 36 | İşletme Ayarları ▸ Yazdırma (15) | 15 anahtar | 15 + yedek yazıcı, kopya, müşteri ekranı (`print-settings.ts`) | Biz | Biz |
| 37 | İşletme Ayarları ▸ Ödeme (7) | İndirim oranları, doğrulama, cari, ortalamadan hariç, entegrasyon tipi | İzinli oranlar (`api/src/pos/ops.dto.ts`); "ortalamadan hariç" artık anasayfa panosunda da uygulanıyor (`api/src/overview/pano.service.ts:157`, `overview.service.ts`) | Eşit | Eşit |
| 38 | İşletme Ayarları ▸ Notlar (5) | 5 not zorunluluğu | 5 + adisyon iptali (`settings.ts`) | Biz | Biz |
| 39 | İşletme Ayarları ▸ Servis Ücreti (3) | Tip, tutar, otomatik | Kişi başı, sipariş türü kapsamı (`ops.dto.ts`) | Biz | Biz |
| 40 | Vardiya kuralları özeti | Salt okunur özet | Planlama ayarları sayfası (`/panel/planlama-ayarlari`) | Eşit | Eşit |
| 41 | POS Onayları | 7 işlem + eşik, onaycılar, SMS | 10 işlem, rol limitleri (`api/src/pos/ops-policy.ts`), imzalı SMS (`remote-approval.service.ts`) | Biz | Biz |
| 42 | Personel Rolleri | Yalnız ad | 7 hazır şablon + yetki (`web/src/pages/pos/rolePresets.ts`) | Biz | Biz |
| 43 | Abonelik | Faturalar, ödeme geçmişi, checkout, taksit | Faturalar, kart, taksit (`BillingPage.tsx`, `api/src/billing/installments.ts`); ödeme geçmişinde kredi paketi satırı | Eşit | Eşit |
| 44 | Ek Abonelikler | Kategori çipli paketler, arama | Çipler + arama (`web/src/pages/panel/market/MarketPage.tsx`) | Eşit | Eşit |
| 45 | Kayıtlı Kartlar | Portal, eşitleme | Kayıtlı kart (`BillingPage.tsx`) | Eşit | Eşit |
| 46 | AI Kredisi | Bakiye, geçmiş, aylık ücretsiz, ek kredi, **kredi satın al**, kendi anahtarım | Satın alma ucu `ai/credit-packs` (`api/src/ai/credit-purchase.controller.ts:28`, `ai.parts.ts`'e kayıtlı), `buyAiCredits` / `aiCreditPurchases` (`api/src/billing/billing.service.ts:428, 487`), `AI_CREDITS` ödeme türü (`billing.service.ts:62-66`), başarılı ödemede fatura (`billing.service.ts:608`); ekran `web/src/pages/panel/ai/AiCreditPurchase.tsx` → `AiCreditsTab.tsx:143`; kendi anahtarı olan hesapta gizli (`AiCreditPurchase.tsx:86`); **kullanım hızına göre "yaklaşık N gün yeter" ve önerilen paket** (`AiCreditPurchase.tsx:34, 63-64`) | Biz (yetme süresi ve paket önerisi). Not: tahsilat sahte sağlayıcıyla; ayrıca platform AI sağlayıcısı sahte (satır 30 notu) | Kardo |
| 47 | AI - MCP | Liste, arşiv, son yazma işlemleri | Satır 31 kodu + OAuth süre ve veri grubu kısıtı | Biz | Biz |
| 48 | API | Anahtarlar, kullanım, yazma kayıtları, yenilikler, kredi bakiyesi | Anahtar başına kullanım tablosu: durum, istek, ret, yazma, son kullanım (`web/src/pages/panel/ApiAccessPage.tsx:552-559`, `api/src/api-access/api-access.service.ts:98-133`); "Yazma kayıtları", "Yenilikler"; API kontörü satılmıyor | Eşit | Eşit |

### Cari Hesap, Şikâyetler, POS Onay Talepleri

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 49 | Cari Hesap | Bakiye, negatif, hareketler | + kredi limiti, kalan limit, vadesi geçmiş (`api/src/pos/accounts.service.ts:99-103`) | Biz | Biz |
| 50 | Şikâyetler | Aşamalı sekmeler, gıda güvenliği, devir, şablon, ayar | Şablon, ayar, ek, zamanlanmış devir (`api/src/pos/complaints/complaint-extras.ts:247-295`); devir bildirimi ayrı "Müşteri şikâyetleri" kategorisinde, artık e-posta ve telefona da gidiyor (`api/src/notifications/preferences.ts:21, 111`; `inAppOnly` kaldırılmış) | Biz | Biz |
| 51 | POS Onay Talepleri | Durum, işlem, **talep eden**, tarih süzgeci; onayla/reddet | Sunucu tarafı süzgeç `from`, `to`, `requester` (`api/src/pos/remote-approval.controller.ts:15-19`), ekranda "Talep eden" ve tarih (`web/src/pages/pos/ApprovalPage.tsx:160`), Geçmiş sekmesinde **talep edene göre özet tablo** (onay oranı, toplam tutar; `ApprovalPage.tsx:132, 171`, `web/src/pages/pos/RequesterTable.tsx`); onay geçmişinde hatalı PIN, medyan karar süresi (`PosApprovalsPage.tsx`) | Biz (talep eden özeti, medyan karar süresi, hatalı PIN) | Eşit |

### Menü dışı rotalar ve kabuk yetenekleri (kapsama düşenler)

| # | Kardo | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 52 | Anlaşmalı şirketler | Şirket, kullanıcılar, kullanım | Şirket/çalışan kartı, limit, sübvansiyon, ekstre (`api/src/pos/corporate/*`); satış ekranında çalışan kodu alanı artık var: cari ödeme penceresinde (`web/src/pages/pos/payment/CorporateCode.tsx:3, 67`, `AccountPicker.tsx:17`), kalan kişi/şirket limiti, şirket payı kadar yazma, limit aşımında yetkili PIN'iyle yazma | Biz (limit, sübvansiyon, yetkili onaylı aşım) | Eşit |
| 53 | `/wifi-passwords` | Wi-Fi şifreleri | QR menüde ve fişte Wi-Fi | Eşit | Eşit |
| 54 | `/payments` (mobil ödeme iade/iptal) | Mobil uygulama ödemeleri | Mobil ödeme kaydı ve panel listesi (`api/src/mobile-app/mobile-app.controller.ts:101, 163`), iade/iptal ucu (`mobile-app.controller.ts:168`, `mobile-app.service.ts:662-674`: kapatan kişi ve neden yazılır); sağlayıcı sahte (`api/src/mobile-app/mobile-pay.ts:17`). Uygulamadan ödenen tutar adisyona ödeme olarak işlenmiyor | Eşit (sahte sağlayıcı; adisyona işleme bekleyen teslim, k-mobil) | Kardo (kodla kapanmaz) |
| 55 | `/scheduled-tasks` | Haritada içerik yok | — | Hüküm yok | Hüküm yok |
| 56 | `/account/security` | Hesap güvenliği | Parola, e-posta, açık oturumlar (`AccountPage.tsx`) | Eşit | Eşit |
| 57 | `/settings/subscription/year-end-campaign` | Yıl sonu abonelik kampanyası | Yok | Kardo (kodla kapanmaz: iş kararı) | Kardo (iş kararı) |
| 58 | ⌘K paleti | Grup, açıklama, gezinme | + kayıt araması (`web/src/lib/navDescriptions.ts`, `CommandPalette.tsx`); açıklamalar artık 7 dilde | Biz | Biz |
| 59 | "Rehber · N dk" | Her sayfada tur | Elle turlar; ikinci denetimde eksik denen üç sayfanın turu artık var: anlaşmalı şirketler (`web/src/lib/tours/partH.ts:138-140`), onay geçmişi (`partF.ts:50-57`), muhasebe aktarımı (`partG.ts:85`); kaldığı yerden devam, ekip durumu | Biz | Biz |
| 60 | Yardım balonu | Sayfaya özel öneri, rehber, destek, WhatsApp | Telefonda artık küçük simge ve alttan kısa sayfa (`web/src/components/shell/HelpBubble.tsx:81, 108`), balondan sayfa bilgisiyle öneri gönderme (`HelpBubble.tsx:142, 278`); **WhatsApp yok** | Kardo (kodla kapanmaz: WhatsApp destek hattı) | Eşit |
| 61 | Rehberler sayfası | 8 bölüm, Başlat/Tekrar | Daha çok bölüm, yarıda kalanlar (`help/GuidesPage.tsx`, `lib/tours/types.ts:11`) | Biz | Biz |

## Kardo kalan satırlar

**Kodla kapanır**

- **34 Panel dili.** Eksik: sayfa gövdelerinin (panel sayfaları, `pages/panel/**`; s-dil sayımıyla ~22.800 metin) yedi dile çevirisi ve tarih/sayı biçiminin seçilen dile bağlanması. Altyapı, ayar ve kabuk tamam. Bekleyen teslim (ikinci aşama). En küçük iş: (1) `web/src/i18n/locales/<dil>.ts` sözlüğünü alan alan dosyalara bölmek (`locales/<dil>/<alan>.ts`) ki paralel ekipler çakışmasın; (2) en çok görülen sayfalardan başlayarak (pano, kişiler, stok, finans) `t('…')` ile sarmak ve 6 dile çevirmek; (3) `toLocaleString('tr-TR')` çağrılarını `useLanguage().locale` ile değiştirmek; (4) `scripts/i18n-denetim.mjs` sayısını CI'da eşik olarak tutmak.

**Kodla kapanmaz**

- **21 QR ile ödeme.** Misafir QR menüsünden ödeme akışı yok; gerçek tahsilat sanal POS hesabı ister. Akışın kendisi `mobile-app/mobile-pay.ts`'deki sahte sağlayıcı kalıbıyla kurulabilir ama gerçek hesap olmadan işe yaramaz. "Ücretsiz kodlar" ticari karar.
- **24 WEGS, 28 Paraşüt/WeFact/DIA/Qapera/e-Adisyon.** Ekran ve iş hazır, `liveDrivers: []`. Sağlayıcı hesabı ve API sözleşmesi gerekir; DIA ve Qapera için ekran da yok.
- **27 Paket platformları ve kurye.** Üretimde sahte sürücü kapalı (`drivers.ts:65`). Platform ortaklığı ve anahtar gerekir.
- **57 Yıl sonu kampanyası.** Abonelik pazarlaması; iş kararı.
- **60 Yardım balonunda WhatsApp.** Destek hattı numarası ve işletme hesabı gerekir; bağlantı eklendiğinde (tek satır) satır "Biz" olur (telefonda kısa balon ve balondan öneri fazlalık).

## Eşit kalan satırlar

- **9 Ön tanımlı notlar:** not başına ürün/kategori kapsamı (yalnız o kategorinin ürününde çıksın), satış ekranında en çok kullanılan önde.
- **15 `mobile-menu`:** öneri yok (Kardo tarafı görülemedi).
- **16 ÖKC:** öneri yok (gerçek cihaz doğrulaması gerekir, kod değil).
- **22 Masa QR:** masa başına SVG ve tek dosyada (zip) toplu SVG; basımevine giden vektör çıktı gerçekten işe yarar.
- **23 AI Ayarları:** kendi anahtarda aylık harcama tavanı (sağlayıcı faturasını şaşırtmasın), tavana yaklaşınca bildirim.
- **25 Fatura satır eşleşmeleri:** eşleşmenin kaç faturada otomatik kullanıldığı sayacı ve hiç kullanılmayanı arşive önerme.
- **29 Teslimat ayarları:** öneri yok.
- **32 OAuth onayı:** öneri yok (gerçek bağlayıcıyla deneme kod değil).
- **37 Ödeme ayarları:** "ortalamadan hariç" seçimin rapor başlığında görünmesi (hangi ortalama yöntemi kullanıldı notu), raporlar arası karışıklığı önler.
- **40 Vardiya kuralları özeti:** öneri yok (bu kapsamda ayrıntı açılmadı).
- **43 Abonelik:** sonraki faturanın tutar önizlemesi (ek paketler + kredi dahil) tek kartta.
- **44 Ek abonelikler:** paket kartında "bu işletmede şu sayfaları açar" listesi.
- **45 Kayıtlı kartlar:** kartın son kullanma tarihi yaklaşınca hesap sahibine bildirim.
- **48 API:** anahtar başına günlük istek tavanı ayarı (bugün yalnız izleniyor).
- **53 Wi-Fi:** şube başına Wi-Fi şifresini QR menüde tek dokunuşla bağlanılan Wi-Fi QR'ı olarak göstermek.
- **54 Mobil ödemeler:** uygulamadan ödenen tutarın adisyona ödeme olarak işlenmesi (k-mobil bekleyen teslim); geldiğinde iade/iptal nedeni ve kapatan kişiyle Biz.
- **56 Hesap güvenliği:** iki adımlı doğrulama (uygulama kodu) yoksa eklemek; varsa öneri yok (bu turda bakılmadı).

## Raporla kod arasındaki tutarsızlıklar

- **Platform AI sağlayıcısı sahte (önemli):** `api/src/ai/provider.ts:11-20` `AI_DRIVER` yalnız `none` ve `fake`; dosyanın kendi notu "gerçek bir sağlayıcı istemcisi bu aşamada yazılmadı". s-ai bunu dürüstçe yazmış, ama k-kredi raporu "Yapay zekâ kredisi satın alma: Kapandı" derken satılan kredinin harcanacağı platform modelinin bağlı olmadığını söylemiyor. Bugün kredi satın alan ve kendi anahtarı olmayan hesap asistandan yalnız kural tabanlı yanıt alır. Gerçek istemci kodu `own-key/providers.ts`'te dört sağlayıcı için zaten var; platform anahtarıyla yeniden kullanılması küçük bir kod işi, platform hesabı ise kodla kapanmaz. Kredi satışı canlıya açılmadan bu bağlanmalı.
- **k-kredi, "RequesterTable geçmiş sekmesinde":** tablo `web/src/pages/pos/RequesterTable.tsx`'te ve onay talepleri sayfasının (`ApprovalPage.tsx`) "Geçmiş" sekmesinde; panel onay geçmişi sayfasında (`PosApprovalsPage.tsx`) değil. Beyan doğru, yer ayrıntısı belirsiz.
- **İkinci denetimin (denetim2-a, satır 51) kendi hatası:** "talep eden süzgeci yok" yanlıştı; `ApprovalPage.tsx`'te "Talep eden" süzgeci tarayıcı tarafında zaten vardı. k-kredi bunu doğru düzeltmiş ve sunucuya taşımış.
- **s-ai, "çaba seçicisi gerçek düşünme çabası":** yalnız kendi anahtarda ve belgede adı geçen modellerde doğru (`effort.ts`); platform tarafında (sahte) eski davranış. Rapor bunu yazıyor; abartı yok.
- **k-mobil "mobil ödeme ve iade/iptal: kapandı":** kod var, ama uygulamadan ödenen tutar adisyona işlenmiyor (raporun kendi notu); bu madde görevde bekleyen teslim olarak duruyor.
- **k-cihaz, k-iletisim, s-satis (çalışan kodu, şikâyet e-postası), s-rehber (üç tur):** beyanlar kodda bulundu, uçlar denetleyiciye ve ekranlar sayfaya bağlı.

## Sayım
Biz 36, Eşit 17, Kardo (kodla kapanır) 1, Kardo (kodla kapanmaz) 6; 1 satır hükümsüz (55). Toplam 61.

İkinci denetime göre değişen satır sayısı: **7**. Eşit → Biz: 12, 51, 52. Kardo → Biz: 30, 46. Kardo → Eşit: 54. Eşit → Kardo (kodla kapanmaz): 60 (WhatsApp eksikliği bu denetimin ölçütüyle "Eşit" sayılamaz). İkinci denetim: Biz 31, Eşit 20, Kardo 9.
