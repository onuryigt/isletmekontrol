# d-genel: dil ikinci aşaması (genel alan)

Dal: `kardo/d-genel`. Taban `origin/kardo/ustunluk` `c098dec0`. Teslimden önce yeniden birleştirildi (`8326b7f3`); alanıma yeni metin gelmedi. Sözlük parçası: `genel`.

Alan: 80 dosya.
- `pages/panel/`: sales-reports, franchise, staffPayments, accounting, network, settings, pano, market, training, help, leave, report-delivery, account, iletisim, support, notifications, bonus, access.
- `pages/legal`, `pages/privacy`, `pages/public`.
- `api/`, `routes.tsx`, `config.ts`.

## Sayılar

- Sarılmamış metin: başlangıçta **3.003**, bitişte **0**. `i18n-denetim --dosya <80 dosya>` sonucu 0; kalan metinlerin hepsinde gerekçeli `// i18n-ignore` var.
- Çevrilen anahtar: **2.127** (2.104 araçla bulundu, 23'ü elle taramada).
- Dil başına eksik: en 0, de 0, fr 0, es 0, ru 0, ar 0. Boş çeviri yok. `cevrilecek/genel.json` silindi.
- Web tip denetimi 0 hata. Alan testlerinin sonucu son bölümde.

## Yapılanlar

- **Sarma:** araçla sarıldı, sonra elle gözden geçirildi.
  - Bölünmüş cümleler tek anahtarda toplandı. Örnekler: `{n} şubede dikkat edilecek bir durum var…`, `{yeni} yeni taslak, {guncel} taslak güncellendi…`, `Kurulum kaydı {surum} sürümüne döner…`, `{ad} kuralını düzenle`, `Dosya en fazla {mb} MB olabilir.`
  - Kalın ya da bağlantılı parçalar için `MARK` ile `withStrong`/`withLink`/`withBold` kullanıldı (LegalConsent, PrivacySections, SupportAccess, SessionsTab, StaffLedger).
  - Baştaki ve sondaki boşlukları taşıyan parça anahtarlar ile anlamsız `{v}` yer tutucuları kaldırıldı.
- **Denetimin görmediği metinler** elle tarandı ve sarıldı:
  - Türkçe harf içermeyen metinler, ör. `Kapat`, `Kaydet`, `Hepsi`, `Dengeli`, `Geldi`, `Verildi`, `Hak`, `Devreden`, tablo başlıkları ve `FIELD_LABELS` ile `FALLBACK` içindekiler.
  - `tx()` ile işaretlenip `t()` olmadan çizilen sabitler: sekme listeleri, `CHIP_LABELS`, `ORDER_TYPE`, `VOID_STATE`, ay ve gün adları, `DOC_STATUS`, `LEAVE_TYPE_LABEL`.
- **Tarih ve sayı biçimleri:** `'tr-TR'` sabitleri `currentLocale()` / `dateFormat()` ile etkin dile bağlandı. Arama karşılaştırmasındaki `toLocaleLowerCase('tr')` ve `localeCompare(…, 'tr')` olduğu gibi kaldı.
- **Arama sözcükleri:** ayar arama sözcükleri (`settingsIndex.ts` keywords) Türkçe kaldı. Arama hem çevrilmiş metinde hem Türkçe metinde yapılıyor.

## Başka ekipleri ilgilendirenler

1. **d-lib'in sabitleri:** `SIDE_LABEL`, `SUPPORT_STATUS_LABEL`, `KIND_LABEL`, `CATEGORY_LABEL`, `METHOD_LABEL`, `SOURCE_LABEL`, `OVERTIME_MODE_LABEL`, `NEED_STATUS_LABEL`, `SESSION_STATUS_LABEL`, `LAST_STATUS`, `MONTH_STATUS`, `OFF_REASON_LABEL`, `FRESHNESS_LABEL`, `DOC_STATUS`, `LEAVE_TYPE_LABEL`. Benim dosyalarımda çizildikleri yerde `t()` ile sarıldılar; anahtarları d-lib'in parçasında olmalı.
2. **d-panel1:** `pages/panel/bonus/TargetKinds.tsx` içindeki `PLAN_TAB_EMPTY` artık getter. Her erişimde `t()` çalışıyor; BonusPage'in bir şey değiştirmesi gerekmiyor.
3. **Ortak dosya:** `kabuk.ts`'e ve başka ekibin parçasına dokunulmadı.

## Bilerek çevrilmeyenler

- **`pages/legal/texts.ts` (68 satır):** `// i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek`. Yasal metnin çevirisi Onur ya da avukat kararı gerektiriyor.
- **`config.ts`:** `BRAND` ("İşletme Kontrol", marka adı) ve "geliştirme" sürüm etiketi `// i18n-ignore` ile bırakıldı.
- **Veri olan metinler:** `'Royalty'` varsayılan ücret adı (kullanıcı verisi), `'Pazaryeri'` ve `'Kategori'` sunucu verisi karşılaştırmaları, `Luca`, `Logo` ve `Mikro` program adları.

## Bağlam gerek

Son birleştirmede genel parçasının 147 anahtarı finans, panel3 ya da tur parçasında da vardı ve farklı çevrilmişti (`i18n.test` çakışma denetimi). Hepsinde genel'deki değer o parçanın çevirisiyle değiştirildi. Çoğu yalnız üslup farkı. Anlamı değişebilenler aşağıdaki tabloda; tam liste için `node` ile genel parçasını öteki parçalarla karşılaştırmak yeterli.

Aynı Türkçe sözcük başka parçalarda farklı anlamda geçebilir. Kabukta bağlamlı anahtar desteği gelince bakılmalı.

| Anahtar | Dosya | Bu alandaki anlam |
| --- | --- | --- |
| `Hak` | leave/LeaveBalancesTab.tsx | yıllık izin hakkı (entitlement); "yetki" değil |
| `Hakediş` / `Hak ediş` | sales-reports/ChannelSettlementsDialog, staffPayments | platform ödemesi (payout) ile personel hak edişi (earning) ayrı çevrildi |
| `Fiş` (muhasebe) | accounting/JournalTab.tsx | muhasebe fişi (voucher / pièce / asiento); satış fişi değil |
| `Açık` | çeşitli | durum ("açık") ile düğme ("aç") ayrı |
| `Oturum` | training/SessionsTab.tsx ile account/AccountPage.tsx | eğitim oturumu ile giriş oturumu (Arapçada ikisi de `جلسة`) |
| `İptal` | sales-reports | iptal sayısı/fiş iptali; "vazgeç" düğmesi değil |
| `Geldi` | training/SessionsTab.tsx | yoklamada "katıldı" |
| `Verildi` | training/SessionsTab.tsx | sertifika verildi |
| `Kurulu` | market/MarketDetails.tsx | modül kurulu (installed) |
| `Tur` | help/GuidesPage.tsx | ekran turu (rehber); finans parçasında "mutabakat turu" (Round) olarak çevrilmiş, o değer alındı |
| `İşlem` | pano/ActivityPage.tsx ve diğerleri | yapılan işlem kaydı; panel3'te eylem sütunu çevirisi alındı |
| `Paket` | market/* | abonelik paketi; tur parçasındaki (paket servis) çeviri alındı |
| `Giriş` / `Çıkış` / `Giren` | staffPayments, account | hesap girişi ya da para girişi/çıkışı, ekrana göre değişiyor; finans parçasının çevirisi alındı |
| `Market` | market/* | entegrasyon pazar yeri. Ürün adıysa "Market" kalmalı; en/de/fr/es "Marketplace", ru "Маркет" çevrildi |

## Emin olunmayan çeviriler

Önerilen terim sözlüğü eklemeleri:
- zimmet: assignment / Ausgabe / attribution / asignación / закрепление / عهدة
- demirbaş: fixed asset / Anlagegut / immobilisation / activo fijo / основное средство / أصل ثابت
- kesim saati: cut-off time / Stichzeit / heure de clôture / hora de corte / время закрытия суток / وقت القطع
- royalty ve ücret kalemi: fr redevance, es cuota
- ekran turu: fr visite, es recorrido

Diğerleri:
- **`İyi ki varsın!`:** kutlama iletisi. de, fr ve es bilerek samimi hitapla (du/tu/tú) çevrildi; resmî hitap kuralının istisnası.
- **İspanyolca:** "costo" ve "CMV" (SMM) Latin Amerika kullanımı. Hedef İspanya ise "coste" ve "coste de ventas" olmalı.
- **Fransızca:** `:` `;` `?` `!` öncesinde bölünmez boşluk (U+00A0) kullanıldı. d-tur da aynı notu düştü; kabuk.ts düz boşluk kullanıyor, birleştirmede birinin seçilmesi gerekir.
- **Rusça:** cinsiyet bilinmeyen fiillerde "(а)" kullanıldı ("Открыл(а)").
- **`Kullanım koşullarını` / `KVKK aydınlatma metnini`:** `{kosullar} okudum…` cümlesine yerleşiyor. ru ve ar'da yalın hâlde yazıldı; cümle içinde hâl uyumu kontrol edilmeli.
- **Bağlamı belirsiz kısa anahtarlar:** `Veriliş`, `Yarıda`, `Bağlama`, `Ödemeyi üstlenen`.

## Testler

Son birleştirmeden sonra:
- Web tip denetimi: 0 hata.
- 65 alan test dosyası ve `src/i18n`: 66 dosya / 786 test geçti. Çakışmalar giderildikten sonra `src/i18n` yeniden koşuldu: 21/21 geçti.
- `i18n-denetim --dosya <80 dosya>`: 0. `i18n-parca durum genel`: tüm dillerde 0 eksik.
