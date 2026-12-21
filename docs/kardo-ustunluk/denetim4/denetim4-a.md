# Dördüncü denetim: a
Kapsam: POS Ayarları (menü yönetimi sayfaları hariç), QR Menü, Entegrasyonlar, Kardo AI, Ayarlar (10 alt sayfa, İşletme Ayarları dahil), Cari Hesap, Şikâyetler, POS Onay Talepleri; "Dikkat çeken yetenekler" ve "Menüde görünmeyen rotalar" bölümlerinden bu alanlara düşenler (satır numaraları `denetim3-a.md` ile aynı).   Bakılan uç: `f1d94dcb` (dal `kardo/ustunluk`)

Yöntem: Kardo tarafı yalnız `00-rea-harita.md` (ve üçüncü denetimin Kardo sütunu). Bizim taraf `~/Projects/isletmekontrol-wt/ustun`; yalnız `grep`, dosya okuma, `git log`/`git show`. Derleme, test, sunucu yok. Üçüncü denetimden bu yana (`aa4bc641..f1d94dcb`) 136 commit, 495 dosya değişti. Ekip raporları (`u-sadakat-qr`, `u-kabuk`, `u-ai`, `u-rapor-satis`, `u-muhasebe`, `u-merkez`) yalnız ipucu; her yeni hükümde sunucu ucu ve onu çağıran ekran birlikte arandı. Üçüncü denetimde "Biz" olan 36 satırın kanıt dosyalarından 23'ü açılıp yoklandı (hepsi yerinde; seçilenlerde anahtar satır da duruyor: `board-look.ts:14` 10 ses, `accounts.service.ts:99-103` limit/vade, `remote-approval.controller.ts:18` talep eden, `credit-purchase.controller.ts:28`). Yollar `apps/` altına göredir.

## Satır satır karşılaştırma

### POS Ayarları (menü yönetimi hariç)
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 1 | Bölümler / Masalar | değişmedi (`web/src/lib/posFloor.ts`, `FloorDesigner.tsx`) | Biz | Biz |
| 2 | Masa Renkleri | değişmedi (`ColorRulesEditor.tsx`) | Biz | Biz |
| 3 | Kampanyalar | değişmedi (`api/src/pos/promotions.ts`) | Biz | Biz |
| 4 | Happy Hour | değişmedi | Biz | Biz |
| 5 | Süreli İndirimler | değişmedi | Biz | Biz |
| 6 | İndirim Türleri | değişmedi (`OpsLists.tsx`) | Biz | Biz |
| 7 | Ödeme Yöntemleri | değişmedi | Biz | Biz |
| 8 | Paket Servis Adresleri | değişmedi (`PanelAddressBook.tsx`) | Biz | Biz |
| 9 | Ön Tanımlı Notlar | Nota ürün/kategori kapsamı, sunucuda doğrulama `checkNoteScope` (`api/src/pos/note-presets.ts:21, 62`; `options.service.ts:38`); son 30 günde en çok kullanılan 5 not önde (`catalog.service.ts:835` `rankNotes`/`noteUsage`); satış ekranında ürünün kapsamındaki notlar, adisyon notunda kapsamsızlar (`web/src/pages/pos/SaleScreen.tsx:25, 164-166, 1668`, `web/src/lib/noteScope.ts`); panelde kapsam penceresi (`web/src/pages/panel/pos/NoteScopeDialog.tsx`, `PosOptionsPage.tsx`). Kapsam paket sipariş formunda uygulanmıyor | Biz (ürüne/kategoriye özel not, kullanım sırası) | Eşit |
| 10 | Tanımlı Cihazlar | değişmedi | Biz | Biz |
| 11 | Yazıcılar | değişmedi (`printers.dto.ts`) | Biz | Biz |
| 12 | Numaratör Ekranları | değişmedi (`api/src/pos/kitchen/board-look.ts:14`) | Biz | Biz |
| 13 | Fiş Şablonları | değişmedi (`templates.controller.ts`) | Biz | Biz |
| 14 | Arka Ekran Slider (+ kiosk) | değişmedi (`slides.controller.ts`) | Biz | Biz |
| 15 | `/pos-settings/mobile-menu` | Değişiklik yok; Kardo tarafı görülemedi | Eşit (Kardo tarafı bilinmiyor) | Eşit |
| 16 | `/pos-settings/tsm-configs` | Değişiklik yok (`hugin-cloud.ts`, `gmp3-local.ts`) | Eşit (gerçek cihazla doğrulanmadı) | Eşit |

### QR Menü
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 17 | Menüler | değişmedi (`api/src/pos/qr/menu-admin.ts`) | Biz | Biz |
| 18 | Geri Bildirimler | değişmedi | Biz | Biz |
| 19 | QR Ayarları | değişmedi; ayrıca Wi-Fi karekodu seçeneği (satır 53) | Biz | Biz |
| 20 | QR Raporları | değişmedi | Biz | Biz |
| 21 | QR ile ödeme, ücretsiz kodlar | Misafir QR menüsünde ödeme akışı hâlâ yok | Kardo (kodla kapanmaz) | Kardo (kodla kapanmaz) |
| 22 | Masa QR üretimi | Masa başına SVG ve bütün masalar için SVG zip: `menuSvg`, `svgFileNames`, `menuSvgZip` (`api/src/pos/qr/menu.ts:102, 114, 126`), uç `format=pdf|svg|zip` (`api/src/pos/delivery/delivery.controller.ts:82-90`); ekranda "Toplu QR PDF indir", "Toplu SVG indir (zip)", masa başına "SVG" (`web/src/pages/pos/delivery/Settings.tsx:198, 304-308`) | Biz (PDF + SVG + zip) | Eşit |

### Entegrasyonlar
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 23 | AI Ayarları | Kendi anahtarda aylık harcama tavanı: `setCap` (`api/src/ai/own-key/own-keys.service.ts:259`), uç `PUT ai/own-keys/:provider/cap` (`own-keys.controller.ts:53`), tavanda istek sağlayıcıya gitmez, `AI_OWN_KEY_CAP` 429 (`own-keys.service.ts:415-423`), eşikte/tavanda bildirim `AI_OWN_KEY_CAP_NEAR/REACHED` (`:456`); ekran `web/src/pages/panel/ai/OwnKeyCap.tsx`, `OwnKeysCard.tsx` içinde. Önceki 4 sağlayıcı, görev başına model, çaba yerinde | Biz (harcama tavanı ve uyarısı) | Eşit |
| 24 | WEGS Ayarları | Değişiklik yok; canlı sürücü yok | Kardo (kodla kapanmaz) | Kardo (kodla kapanmaz) |
| 25 | Fatura Satır Eşleşmeleri | Kullanım sayacı `useCount`/`lastUsedAt` (`api/src/finance/line-matches.service.ts:152-176`); önerilerin toplu kabulü `POST finance/line-matches/accept-suggestions` (sunucu öneriyi yeniden hesaplar) ve kullanılmayanı arşivleme `…/archive-unused` (`api/src/finance/e-belge/einvoice.controller.ts:151, 157`); ekranda seçim, "Kullanılmıyor" rozeti, toplu arşiv (`web/src/pages/panel/finance/LineMatchesPage.tsx:179, 182, 303`) | Biz (toplu öneri kabulü, kullanılmayanı ayıklama) | Eşit |
| 26 | Paket Siparişler (ekran) | değişmedi | Biz | Biz |
| 27 | Platform yapılandırmaları | Değişiklik yok | Kardo (kodla kapanmaz) | Kardo (kodla kapanmaz) |
| 28 | Paraşüt, WeFact, DIA, Qapera, e-Adisyon | Değişiklik yok (u-muhasebe e-Adisyon XML arşivi ekledi ama dış gönderim yok) | Kardo (kodla kapanmaz) | Kardo (kodla kapanmaz) |
| 29 | `/integrations/delivery-settings` | Değişiklik yok | Eşit | Eşit |

### Kardo AI
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 30 | Kardo Asistan | değişmedi; üçüncü denetimdeki "platform sağlayıcısı sahte" notu kapandı: `PlatformAiProvider` (`api/src/ai/provider.ts:273`), `AI_DRIVER=claude|openai|xai|gemini` (`provider.ts:11-16, 332-342`), `AI_API_KEY` zorunlu (`:244`); kredi ayırma/düşüm/iade `reserveCall`/`releaseCall`/`settleCall` (`api/src/ai/ai-ledger.ts:161, 183, 197`). Canlıda ortam değişkeni gerekir | Biz | Biz |
| 31 | Yapay Zekâ Bağlantısı (MCP) | değişmedi (`write-tools.ts`) | Biz | Biz |
| 32 | `/oauth/consent` | Değişiklik yok (sayfa çevrildi) | Eşit | Eşit |

### Ayarlar
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 33 | İşletme Bilgileri (+ Admin Erişimi) | değişmedi (`api/src/platform/view.service.ts`) | Biz | Biz |
| 34 | İşletme Ayarları ▸ Tercihler (panel dili) | Sözlük parçalara bölünmüş ama her dilde yalnız iki parça var: `web/src/i18n/locales/<dil>/kabuk.ts` ve `tur.ts` (en, de, fr, es, ru, ar). Sayfa gövdelerinden yalnız 19 panel dosyası i18n içe aktarıyor (365 dosyadan; `pages/panel/ai` 10, `pages/panel/loyalty` 7, `PanelLayout.tsx`, `pos/PosPanelMenu.tsx`); örnek `AiCreditsTab.tsx:45` `t`, `tx`. `BillingPage.tsx`, `ApiAccessPage.tsx`, `LineMatchesPage.tsx`, `PosLoyaltyProgramPage.tsx` Türkçe. Panel sayfalarında 239 `tr-TR` biçim çağrısı duruyor. İkinci aşama dalları (`origin/kardo/d-*`) var, ortak dala yalnız tur parçası birleşmiş | Kardo (kodla kapanır); ikinci aşama sürüyor | Kardo (kodla kapanır) |
| 35 | Genel (32) | değişmedi | Biz | Biz |
| 36 | Yazdırma (15) | değişmedi | Biz | Biz |
| 37 | Ödeme (7) | Şube gelir raporu "ortalamadan hariç" ayarını işletme başına uyguluyor ve başlıkta/baskıda yöntemi yazıyor: `averageBasis` (`api/src/sales/sales-depth.service.ts:941, 2319-2323`), ekranda (`web/src/pages/panel/sales-reports/SalesReportPage.tsx:668, 733`). Ekibin kendi raporu Kardo'nun bu seçimi raporda zaten gösterdiğini yazıyor | Eşit | Eşit |
| 38 | Notlar (5) | değişmedi | Biz | Biz |
| 39 | Servis Ücreti (3) | değişmedi | Biz | Biz |
| 40 | Vardiya kuralları özeti | Değişiklik yok | Eşit | Eşit |
| 41 | POS Onayları | değişmedi (`api/src/pos/ops-policy.ts`) | Biz | Biz |
| 42 | Personel Rolleri | değişmedi (`rolePresets.ts`) | Biz | Biz |
| 43 | Abonelik | "Sonraki fatura" dökümü: temel ücret, her ek paket, KDV, toplam, yenilemeyle değişenler, bu dönem alınan AI kredisinin tek seferlik olduğu (`api/src/billing/next-invoice.ts`, `billing.service.ts:42, 251-253` `nextInvoicePreview`); ekran `web/src/pages/panel/NextInvoiceCard.tsx` → `BillingPage.tsx` | Biz (sonraki fatura önizlemesi) | Eşit |
| 44 | Ek Abonelikler | Paket kartında "Açtığı sayfalar", ayrıntıda tam liste; menüden türetilir (`web/src/pages/panel/market/modulePages.ts`, `MarketPage.tsx:33, 259`, `MarketDetails.tsx:9`). Yalnız istemci; menü tanımından türediği için sunucu kuralı gerekmiyor | Biz | Eşit |
| 45 | Kayıtlı Kartlar | Kart süresi bitmeden 30 gün ve ayrıca 7 gün kala e-posta + uygulama içi uyarı (`api/src/billing/notices.ts:18-20, 125`, `mail/billing-templates.ts`) | Biz (son kullanma uyarısı) | Eşit |
| 46 | AI Kredisi | değişmedi; satılan kredinin harcanacağı platform modeli artık gerçek sürücüye bağlanabiliyor (satır 30). Tahsilat sahte sağlayıcıyla | Biz | Biz |
| 47 | AI - MCP | değişmedi | Biz | Biz |
| 48 | API | Anahtar başına günlük istek tavanı (`api/src/api-access/api-access.dto.ts:31, 38`), sunucuda 429 `DAILY_LIMIT` ve gece yarısına `Retry-After` (`api/src/api-access/api-key.guard.ts:192-223`); listede "N / tavan" ve "Günlük tavan doldu" (`web/src/pages/panel/ApiAccessPage.tsx:217-219, 361`). Kardo'nun "kredi bakiyesi"ne karşılık bizde API kontörü yok (API ücretlendirilmiyor) | Biz (günlük tavan, anahtar başına kullanım) | Eşit |

### Cari Hesap, Şikâyetler, POS Onay Talepleri
| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 49 | Cari Hesap | değişmedi (`api/src/pos/accounts.service.ts:99-103`) | Biz | Biz |
| 50 | Şikâyetler | değişmedi (`complaint-extras.ts`) | Biz | Biz |
| 51 | POS Onay Talepleri | değişmedi (`remote-approval.controller.ts:18`, `RequesterTable.tsx`) | Biz | Biz |

### Menü dışı rotalar ve kabuk yetenekleri
| # | Kardo | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 52 | Anlaşmalı şirketler | değişmedi (`CorporateCode.tsx`) | Biz | Biz |
| 53 | `/wifi-passwords` | Menü ayarında "Wi-Fi karekodunu menüde göster" (varsayılan kapalı; `web/src/pages/pos/delivery/Settings.tsx:223, 236`); standart `WIFI:` karekodu, şifresiz ağ `nopass` (`api/src/pos/qr/wifi.ts:19`); misafir menüsüne `wifiNetworks` (`api/src/pos/qr/qr.service.ts:35, 194-202`); ekranda ağ kartı ve şifre kopyalama (`web/src/pages/pos/delivery/MobileMenu.tsx:31, 322`); fişte Wi-Fi önceden var | Biz (tek dokunuş bağlanılan Wi-Fi karekodu) | Eşit |
| 54 | `/payments` (mobil ödeme iade/iptal) | Uygulamadan ödenen tutar artık adisyona işleniyor: `postPayment` (`api/src/mobile-app/mobile-pos.service.ts:247-301`, "Uygulama" ödeme yöntemi `:234-239`, `ticketPaymentId` bağı `:279-283`), ödeme anında çağrı (`mobile-extras.service.ts:340`) ve yeniden deneme (`mobile-pos.service.ts:301`); iade/iptal ucu ve nedeni önceki gibi (`mobile-app.controller.ts:168`). Sağlayıcı sahte | Eşit (sahte sağlayıcı; akış uçtan uca var, Kardo'ya karşı somut fazlalık yalnız neden/kapatan kişi kaydı) | Eşit |
| 55 | `/scheduled-tasks` | — | Hüküm yok | Hüküm yok |
| 56 | `/account/security` | Parola, e-posta, açık oturumlar üstüne iki adımlı doğrulama (TOTP): uçlar `me/two-factor`, `setup`, `confirm`, `backup-codes`, `disable`, cihaz silme, rol bazında zorunluluk `roles/two-factor`, `roles/:id/two-factor` (`api/src/account/two-factor.controller.ts:32-82`); girişte ikinci adım ve "bu cihazı hatırla" (`api/src/auth/auth.service.ts:136-148`); ekran `web/src/pages/panel/account/TwoFactorCard.tsx` → `AccountPage.tsx:258`, `web/src/pages/panel/RoleTwoFactorSection.tsx:23-24`. Haritada Kardo'nun 2FA'sına dair iz yok (`00-rea-harita.md:207` yalnız rota) | Biz (2FA, yedek kod, rol bazında zorunluluk) | Eşit |
| 57 | `/settings/subscription/year-end-campaign` | Yok | Kardo (kodla kapanmaz: iş kararı) | Kardo (kodla kapanmaz) |
| 58 | ⌘K paleti | değişmedi (`navDescriptions.ts`) | Biz | Biz |
| 59 | "Rehber · N dk" | değişmedi; turlar artık altı dilde (`locales/<dil>/tur.ts`) | Biz | Biz |
| 60 | Yardım balonu | WhatsApp hâlâ yok (`web/src/components/shell/HelpBubble.tsx`'te `whatsapp`/`wa.me` geçmiyor) | Kardo (kodla kapanmaz: WhatsApp destek hattı) | Kardo (kodla kapanmaz) |
| 61 | Rehberler sayfası | değişmedi | Biz | Biz |

## Kardo kalan satırlar

**Kodla kapanır**

- **34 Panel dili.** Eksik: sayfa gövdelerinin yedi dile çevirisi ve biçimin dile bağlanması. Bugün ortak dalda yalnız `kabuk` ve `tur` parçaları altı dilde; 365 panel dosyasından 19'u çevrili, 239 `tr-TR` biçim çağrısı duruyor. İkinci aşama sürüyor (`origin/kardo/d-*` dalları birleşmedi). En küçük iş: (1) `d-*` dallarını alan alan birleştirip her biri için `locales/<dil>/<alan>.ts` parçası eklemek; (2) `toLocaleString('tr-TR')` çağrılarını seçilen dilin yerel ayarına bağlamak; (3) `scripts/i18n-denetim.mjs` sayısını CI'da eşik olarak tutmak.

**Kodla kapanmaz**

- **21 QR ile ödeme:** misafir QR menüsünde ödeme yok; gerçek tahsilat sanal POS hesabı ister.
- **24 WEGS, 28 Paraşüt/WeFact/DIA/Qapera/e-Adisyon:** canlı sürücü yok; sağlayıcı hesabı ve sözleşme gerekir.
- **27 Paket platformları ve kurye:** platform ortaklığı ve anahtar gerekir.
- **57 Yıl sonu kampanyası:** iş kararı.
- **60 Yardım balonunda WhatsApp:** destek hattı numarası gerekir; bağlantı tek satır.

## Eşit kalan satırlar

- **15 `mobile-menu`:** Kardo tarafı bilinmiyor (sayfa boş açılmıştı).
- **16 ÖKC:** gerçek cihaz doğrulaması gerekir; kod işi değil.
- **29 Teslimat ayarları:** düz tanım ekranı.
- **32 OAuth onayı:** düz onay ekranı; gerçek bağlayıcıyla denenmedi.
- **37 Ödeme ayarları:** ayar ve rapor notu iki tarafta da var; "Biz" için en küçük iş: "ortalamadan hariç" etkisini raporda yan yana iki sayıyla (dahil/hariç ortalama) göstermek.
- **40 Vardiya kuralları özeti:** düz salt okunur özet.
- **54 Mobil ödemeler:** sahte sağlayıcı; "Biz" için en küçük iş: kısmi iade (satır ya da tutar bazında) ve iadenin adisyon ödemesini kendiliğinden ters kayda çevirmesi (`api/src/mobile-app/mobile-pos.service.ts`, `mobile-app.service.ts`).

## Raporla kod arasındaki tutarsızlıklar

1. **u-rapor-satis, satır 37 "Biz":** raporun kendi Kardo sütunu "seçim raporda görünüyordu" diyor; eklenen `averageBasis` notu (`sales-depth.service.ts:2319`) bu durumda Kardo'yu yakalar, aşmaz. "Biz" iddiası kendi tablosuyla çelişiyor; Eşit verildi.
2. **Panel dili (ikinci aşama):** `06-dil-ikinci-asama.md` alan alan parça öngörüyor; ortak dalda her dilde yalnız `kabuk.ts` ve `tur.ts` var. 3eb7f816 "sadakat ve yapay zekâ sayfaları altı dilde" diyor ve bu doğru (sayfalar `t()` kullanıyor, metinler `tur.ts` parçasında), ama `pages/panel/loyalty` dışındaki sadakat ekranı `pages/panel/pos/PosLoyaltyProgramPage.tsx` çevrilmemiş.
3. **u-sadakat-qr, satır 9:** not kapsamı yalnız satış ekranında uygulanıyor; paket sipariş formu (`OrderForm`) bütün notları gösteriyor (rapor bunu "Yapılmayanlar"da yazıyor). Ayrıca ekibin db koşusunda `pos-options.e2e-spec.ts` içinde bir test kalmış (seçim grubu dönem kullanımı; ekip "önceden vardı" diyor), kodla doğrulanmadı.
4. **u-ai:** platform sürücüsü kodda var (`provider.ts:273, 332-342`), ama platformun kurulum asistanı anahtarı (`platform/ai-settings.controller.ts`, veritabanında) bu sürücüyle birleştirilmedi; iki ayrı anahtar kaynağı kalıyor (raporda yazıyor). Gerçek çağrı denenmedi.
5. **u-kabuk, satır 45 "zaten vardı":** 30 gün kala kart uyarısı üçüncü denetimden önce de varmış (`notices.ts:18`); üçüncü denetim bunu görmeden "Eşit" vermişti. Bu tur yalnız 7 günlük son hatırlatmayı ekledi (`notices.ts:20, 125`).
6. **u-muhasebe, satır 25 "kullanım sayacı zaten vardı":** doğru (`line-matches.service.ts:152`); yeni olan toplu kabul ve arşivleme uçları, kodda ve ekranda bulundu.

Diğer beyanlar (u-sadakat-qr 22, 53; u-kabuk 43, 44, 48; u-ai 23; u-merkez 2FA; k-mobil adisyona işleme) kodda bulundu; uçlar denetleyiciye, ekranlar sayfaya bağlı.

## Alan özeti

- **POS Ayarları (1–16):** Biz 14, Eşit 2, Kardo 0; açıkça bizde, kalan ikisi Kardo tarafı ya da cihaz bilinmediği için Eşit.
- **QR Menü (17–22):** Biz 5, Eşit 0, Kardo 1 (kodla kapanmaz); bizde, yalnız misafirin QR'dan ödemesi sanal POS hesabı bekliyor.
- **Entegrasyonlar (23–29):** Biz 3, Eşit 1, Kardo 3 (kodla kapanmaz); ekranlar bizde daha güçlü, ama canlı muhasebe ve paket platformu bağlantısı Kardo'da.
- **Kardo AI (30–32):** Biz 2, Eşit 1, Kardo 0; bizde, platform sağlayıcısı artık gerçek sürücüye bağlanabiliyor.
- **Ayarlar (33–48):** Biz 13, Eşit 2, Kardo 1 (kodla kapanır); bizde, tek açık panel sayfa gövdelerinin çevirisi.
- **Cari, Şikâyet, Onay (49–51):** Biz 3; bizde.
- **Menü dışı rotalar ve kabuk (52–61):** Biz 6, Eşit 1, Kardo 2 (kodla kapanmaz), hükümsüz 1; bizde, WhatsApp ve yıl sonu kampanyası iş kararı.

## Sayım

Biz 46, Eşit 7, Kardo (kodla kapanır) 1, Kardo (kodla kapanmaz) 6; 1 satır hükümsüz (55). Toplam 61. (Üçüncü denetim: Biz 36, Eşit 17, Kardo (kodla kapanır) 1, Kardo (kodla kapanmaz) 6.)

Üçüncü denetime göre değişen satır sayısı: **10**, hepsi Eşit → Biz: 9, 22, 23, 25, 43, 44, 45, 48, 53, 56. Eşit kalan önerili satırlar: 37 (ekibin kendi raporu Kardo'da da var diyor), 54 (sahte sağlayıcı, fazlalık zayıf).
