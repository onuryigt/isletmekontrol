# denetim5-dil — Panel dili (beşinci, kısa denetim)

Bakılan dal: `kardo/ustunluk`, uç `aeaa4b11d35e15f6edf8ee290d4607df7af2ca07` (21 Ara 2026 11:46, "Son işler görev belgesi: dil tekleştirme ve beşinci denetim"). Çalışma kopyası `~/Projects/isletmekontrol-wt/ustun` temiz; hiçbir dosya değiştirilmedi. Yollar `apps/web/src/` köklüdür, aksi yazılmadıkça.
Kardo tarafı yalnız haritadan: `00-rea-harita.md:11` (SPA'da i18n var) ve `:314` "Tercihler (2): varsayılan dil, etkin diller (7 dil)". Haritada kişi düzeyinde seçim, sunucu metinlerinin dili ya da sayfaların ne kadarının çevrili olduğu yazmıyor.

## Satır satır hüküm

| Satır | Konu | Kanıt (bizde) | Denetim 4 | Denetim 5 |
|---|---|---|---|---|
| a:34 | İşletme Ayarları ▸ Tercihler (panel dili) | 7 dil: `i18n/languages.ts:9`. Hesap düzeyinde varsayılan dil ve açık diller: `api/prisma/schema.prisma:112-115` (Account), `accounts/languages.controller.ts:54-65` (kaydı ve denetim izi), ekranı `components/shell/LanguageMenu.tsx:112-167`. Kişi düzeyi: `schema.prisma:594` (Membership.language), `LanguageMenu.tsx:54-65` → `PUT /account/languages/me`; `auth.service.ts:187-189` erişim yanıtına koyar, `LanguageMenu.tsx:30-39` uygular. Cihazda son seçim: `i18n/index.tsx:35,67-71`; giriş ekranında tarayıcı dili: `index.tsx:94-103`, `pages/auth/AuthShell.tsx:23-31`. Sözlük 11 parça × 6 dil, 18.237 çeviri, 18.065 kaynak anahtarda 0 eksik (`i18n-denetim` çıktısı). | Kardo (kodla kapanır) | **Biz** |
| c:81 | Dil: panel 7 dilde | `i18n-denetim` ve `--genis`: bütün alanlarda "Toplam sarılmamış: 0"; panel alanları (ör. `panel/pos` 94 dosya / 5403 sarılı, `panel/stock` 28 / 2080, `panel (kök)` 118 / 6850). Denetim 4'ün saydığı "yalnız kabuk+tur parçası" durumu kapandı: `i18n/locales/en/` altında finans, genel, kabuk, lib, panel1–3, pos1–2, stok, tur. Biçim etkin dile bağlı: `i18n/index.tsx:108-134` (`currentLocale`, `numberFormat`, `dateFormat`), `lib/format.ts:115,123` (para), `lib/treasury.ts:39`. MUI metinleri: `index.tsx:229,256`. RTL: `index.tsx:236-263`, `i18n/rtl.ts`. | Kardo (kodla kapanır) | **Biz** |

Gerekçe: Kardo haritada yalnız hesap düzeyinde "varsayılan dil + etkin diller (7)" gösteriyor. Bizde aynısı (sunucu kuralı `normalizeLanguages`: varsayılan her zaman açık dillerde, `accounts/languages.ts:16-26`, + ekran) var, üstüne kişi düzeyinde seçim, cihaz belleği, Arapçada RTL ve MUI yerel metinleri geliyor. Kardo'nun sayfa çeviri oranını haritadan ölçemiyoruz; bizdeki açıklar aşağıda. Bunlar "Biz" hükmünü değiştirmiyor ama küçük iş listesine girer.

## Ölçümler

### (1) Denetim betiği
`node scripts/i18n-denetim.mjs` ve `--genis`: ikisinde de "Toplam sarılmamış: 0", 107 bağlamlı anahtar, altı dilde 0 eksik / 0 yer tutucu uyumsuz / 0 parçalar arası çelişki.

### (2) Rastgele 40 panel dosyası (tohum 5; betik `scratchpad/denetim5/dil_ornek.py`, çıktı `ornek.out`)
- 40 dosyada 2.527 `t()/tx()/translate()` anahtarı. Altı dilin sözlüğünde eksik **0** (tek "eksik" görünen `pages/panel/pos/richText.tsx:5` belge yorumundaki örnek, gerçek çağrı değil).
- Örneklemde betiğin kaçırdığı sarılmamış görünür metin: `finance/InvoiceFormDialog.tsx:957` `label="KDV"`, `ReceiptDetail.tsx:214` `label="KDV"`, `BonusSharePage.tsx:249` `placeholder="12.500,00"` (Türk sayı yazımı sabit).
- Bunun üzerine bütün panel + `components` taraması (`label|title|placeholder|helperText|aria-label="…"`, 27 eşleşme). Gerçek kaçaklar (**12 yer**):
  - `E-posta`: `PeopleDialogs.tsx:197`, `SetupWizard.tsx:167`, `person/AccountTab.tsx:66`; `E-postayla`: `support/SupportThread.tsx:60`
  - `KDV`: `ReceiptDetail.tsx:214`, `finance/EInvoicePage.tsx:658`, `finance/InvoiceFormDialog.tsx:957`, `pos/SetupWizard.tsx:129` (sözlükte `'KDV'` anahtarı var, örneğin `en/finans.ts`; eksik olan sarmak)
  - Türkçe yer tutucu: `CountsPage.tsx:610` `"adet"`, `stock/SettingsPage.tsx:233` `"koli"`, `pos/PromotionEditor.tsx:127,145` `"GG.AA.YYYY"`, `"SS:DD"`, `loyalty/MobileAppPage.tsx:168,282` `"… ya da …"`
  - Diğerleri (API, CSV, IBAN, POS, QR, https://, `C:\KasaVerisi\Disari`, `EGT-…`) dilden bağımsız, sorun değil.
  - Neden kaçıyor: betik (`--genis` dahil) JSX özniteliğindeki düz string'i ve Türkçe harfsiz kısa kısaltmaları sayamıyor.
- `pages/panel/pos/pos6Nav.tsx:20-30` `keywords` Türkçe eş anlamlılar. Görünmüyor ama ⌘K yabancı dilde bu eş anlamlılarla eşleşmez (aşağıda).

### (3) Kabuk
- **Menü:** etiketler çiziliyor ve aramaya giriyor, çevrili (`pages/panel/PanelLayout.tsx:641-642`). Bilinen dil kapsamı: 7 dil.
- **⌘K:** sayfa adları çevrili gelir, ama arama sadeleştirmesi `lib/shellIndex.ts:143-149` `fold()` `[^a-z0-9]` dışındaki her harfi siliyor. Ölçüm: `fold('Склад') → ''`, `fold('المخزون') → ''`, `fold('Réglages') → 'r glages'`. `matchScore` (`shellIndex.ts:152-154`) boş sorguda 1 döner. **Rusça ve Arapçada ⌘K'ye ne yazılırsa yazılsın ilk 6 sayfa çıkar; arama çalışmıyor.** de/fr/es aksanlı harfler bölünür; iki taraf da aynı biçimde katlandığından çoğu eşleşme sürer. Ayrıca `CommandPalette.tsx:128` eylem anahtar sözcükleri Türkçe sabit.
- **Turlar:** `components/shell/tourText.ts:72` `hasTranslation` ile çeviriyor; Arapça hedef testi `tourText.test.tsx:59-176`. Kabuk dosyaları `--genis --dosya` ile 0 sarılmamış (HelpBubble, TourHost, CommandPalette, NavMenu, TopBarTools, ShellCrumbs).
- **Yardım balonu:** `HelpBubble.tsx` 0 sarılmamış.
- **MUI metinleri:** `i18n/index.tsx:229` yedi `Localization`, tema `:256`.
- **Belge başlığı:** `index.tsx:203,243-251` uygulama başlığını çeviriyor; panel sayfaları kendi başlığını koymuyor (`usePageMeta` yalnız herkese açık sayfalarda, `lib/pageMeta.ts:30-39`; orada `og:locale` sabit `tr_TR`, kapsam dışı).
- **Tarih/sayı/para:** genel yardımcılar etkin dili izliyor (`lib/format.ts:115,123`; 179 dosya `currentLocale/numberFormat/dateFormat/useLanguage` kullanıyor). Para birimi bilerek TRY/₺ (`index.tsx:114-117`). Panelde ekrana basılan sabit `'tr-TR'` biçimi **11 yerde** kaldı: `PosReceiptActions.tsx:598`, `posAgent.tsx:431,434,437,440`, `pos/CatalogExtras.tsx:71`, `BonusSharePage.tsx:195`, `pos/KitchenPanel.tsx:82`, `pos/PosLoyaltyProgramPage.tsx:255-257` (denetim 4: 239). Geri kalan `'tr-TR'` kullanımları küçük/büyük harf katlama ve sıralama içindir (`toLocaleLowerCase`, `localeCompare`), doğru. `components/assistant/AssistantPanel.tsx:515` ses tanıma `rec.lang = 'tr-TR'` sabit.
- **RTL:** `dir`/`lang` belgeye yazılıyor (`index.tsx:239-242`), emotion için stylis çevirici (`rtl.ts:12-39`). Tailwind yok. Emotion dışında fiziksel yön içeren inline stil 2 yerde: `staffPayments/PayEstimatePage.tsx:321` `paddingLeft: 18` (liste girintisi Arapçada yanlış tarafta kalır); `TourHost.tsx:146` koordinat, doğru. Simgeler (oklar) çevrilmiyor (`rtl.ts:10-11` bilerek).

### (4) Bağlamlı anahtarlar: 30 örnek (107'den; `baglam.py`, çıktı `baglam.out`)
30 örnekten 30'u kullanıldığı yerdeki anlama uyuyor. Örnekler: `Teslim|stok` → Received (`purchasing/OrderDetail.tsx:104`); `Hedef|varış` → Destination (`stock/TransfersPage.tsx:386`); `Çıkış|mesai` → Clock-out / de Gehen (`AttendancePanelPage.tsx:269`); `İptal|sertifika` → Revoke (`TrainingCoursePage.tsx:512`); `İşlemler|eylem` → Actions (`PeoplePage.tsx:465`); `Uygun|müsait` → Available (`lib/availability.ts:31`); `Kalan|denetim` → Failed (`inspections/InspectionsPage.tsx:248`, değer `failed`); `Kişi|sayı` → Guests (`lib/receipts.ts:74`); `İzin|rıza` → Consent (`pos/PosPaymentReportsPage.tsx:261`); `Bağlama|boş` → Don't link (`network/NetworkTabs.tsx:575`); `Konu|eposta` → Subject (`finance/MutabakatPage.tsx:193`). Bağlamsız karşılık bu yerlerin 14'ünde yanlış olurdu (Leave, Compliant, Imported, Cancel, Remaining, Appearance, …). Zayıf ama yanlış değil: `Fiş|belge` → en "Voucher", ru "Бухгалтерский документ" (`accounting/JournalTab.tsx:135`, fiş sayısı kutucuğu; "Entries" daha doğal olurdu).

### (5) Dil seçiminin saklandığı yer ve sunucu metinleri
- **Saklama:** üç katman. Hesap: `Account.defaultLanguage` + `languages[]`, değiştirmek yalnız sahibe açık; denetim izine yazılıyor (`languages.controller.ts:54-65`), kapatılan dili seçmiş kişiler temizleniyor (`cleared`). Kişi: `Membership.language` (üyelik başına, yani aynı kişi farklı işletmede farklı dil seçebilir). Cihaz: `localStorage['ik.panel.dil']`. Sunucudaki değer cihazdakini ezer (`LanguageMenu.tsx:25-38`).
- **Sunucu metinleri hep Türkçe:** API dilden habersiz. `Accept-Language` okunmuyor; `membership.language` yalnız `languages.controller.ts` ve `auth.service.ts` içinde. Sonuçlar:
  - **Hata iletileri:** `BadRequestException('…')` 1.327 Türkçe ileti (ör. `reports/period.ts:57-63`). İstemci `api/client.ts:75-80` sunucunun iletisini olduğu gibi gösteriyor. Yalnız varsayılanlar (`:68`), doğrulama özeti (`:56-63`) ve 401 çevriliyor; yabancı dilli panelde hata kutuları Türkçe çıkar. `client.ts:84` `/hatalı/` kontrolü de Türkçe metne bağlı.
  - **Bildirim ve e-posta:** `subject:` taşıyan 28 sunucu dosyası Türkçe.
  - **Dışa aktarım:** sunucu tarafında `Content-Disposition` döndüren 49 dosya (ör. `reports/reports.controller.ts`, `treasury/treasury.controller.ts`, `accounting/accounting.controller.ts`), başlıklar Türkçe. İstemcide üretilen CSV'ler çevrili (ör. `PosPaymentReportsPage.tsx:261` `csv: r => translate(…)`).

## Yarım / tutarsız bulunanlar
1. **⌘K Rusça ve Arapçada çalışmıyor:** `lib/shellIndex.ts:143-149` Latin dışı harfleri siliyor, her sorgu her sayfayla eşleşiyor. Test yok (Kiril/Arap harfli ⌘K testi bulunamadı).
2. **Betiğin kaçırdığı 12 sarılmamış öznitelik metni** (yukarıdaki liste). `i18n-denetim` "0" diyor, gerçekte sıfır değil.
3. **Panelde ekrana basılan 11 sabit `'tr-TR'` biçimi**, ayrıca ses tanıma dili sabit `tr-TR`.
4. **Sunucu metinleri tek dilli:** hata, bildirim, e-posta ve sunucu dışa aktarımları. Ekran tarafı kişi dilini biliyor, sunucu kuralı yok. "Sunucu kuralı ve ekran birlikte" ölçütüne göre panel dili ekran tarafında tam, sunucu tarafında yarım.
5. **Eskimiş metinler:** `LanguageMenu.tsx:158` kullanıcıya hâlâ "Sayfa içerikleri henüz kısmen çevrilidir" diyor. `i18n/languages.ts:3` yorumu `locales/<dil>.ts` diyor, gerçekte `locales/<dil>/<parça>.ts`.
6. **RTL küçük:** `PayEstimatePage.tsx:321` inline `paddingLeft`.

## Hüküm ve en küçük iş listesi (Biz'i sağlamlaştırmak için)
Hüküm **Biz** (iki satır da). Kardo'nun haritadaki yeteneği (7 dil, hesapta varsayılan ve etkin diller) bizde sunucu kuralı ve ekranıyla var; kişi düzeyi seçim, RTL ve MUI yerelleştirmesi fazladan.
En küçük iş:
1. `fold()` Unicode'a açılmalı: `normalize('NFD')` + birleşik işaretleri silme + `[^\p{L}\p{N}]+` (u bayrağı). Bir de ru/ar ⌘K testi.
2. 12 öznitelik metni `t()` ile sarılmalı. `i18n-denetim` JSX özniteliklerindeki düz string'leri de saymalı (kısaltma listesi: API, CSV, IBAN, QR, POS hariç).
3. 11 `toLocaleString('tr-TR')` → `numberFormat()/dateFormat()`. `AssistantPanel.tsx:515` → `currentLocale()`.
4. Sunucu: istemci `Accept-Language` göndermeli (ya da sunucu `membership.language` okumalı). En az hata iletileri için ya kod tabanlı ileti (istemci `code` → `t()`) ya da sunucuda sözlük kullanılmalı. E-posta/bildirim ve sunucu dışa aktarım başlıkları ikinci adım.
5. `LanguageMenu.tsx:158` uyarısını kaldırmak ya da güncellemek. `PayEstimatePage.tsx:321` → `paddingInlineStart`.

## Kapsam dışı yüzeyler (ölçülmedi ya da ayrı altyapı)
- **Satış ekranı `pages/pos`:** ayrı dil altyapısı (`pages/pos/terminalLanguage.ts`, diller tr/en/nl/ru/uz/pl/ro/sr). `'tr-TR'` içeren 31 dosya orada.
- **Üye sayfaları / misafir menüsü:** POS dil altyapısını kullanıyor (`i18n/languages.ts:6-7`). Ölçülmedi.
- **Personel uygulaması `pages/staff`:** betiğe göre 39 dosya, 0 sarılmamış. Elle örneklenmedi.
- **Basılı fiş / mutfak fişi şablonları:** ölçülmedi.
- **Sunucu metinleri:** yukarıda sayıldı, çeviri kalitesine bakılmadı.
- **Platform yönetimi `pages/platform`:** 12 dosyada `'tr-TR'`. Panel değil, kapsam dışı.
- **Herkese açık site `pages/site` ve `usePageMeta`:** `og:locale` `tr_TR` sabit. Kapsam dışı.

## Sayım (dördüncü denetime göre)
- Bakılan satır: 2 (a:34, c:81).
- Değişen: 2. İkisi de Kardo (kodla kapanır) → Biz.
- Denetim 4 c bölümü toplamı (Biz 67, Eşit 9, Kardo kodla kapanır 1, kodla kapanmaz 4) bu satırla Biz 68, Eşit 9, Kardo kodla kapanır 0, kodla kapanmaz 4 olur. a bölümünde 34. satır Kardo'dan Biz'e geçer.
