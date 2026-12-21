# s-dil · Panel dili, birinci aşama

Dal: `kardo/s-dil` (taban `origin/kardo/ustunluk`). Göç aralığı 20270301140000–140999, kullanılan: `20270301140000_panel_dili`.

## Kapanan

**Altyapı (POS'taki gibi, panel için ayrı)**
- `apps/web/src/i18n/`: Türkçe kaynak metin anahtardır: `t('Kaydet')`, `t('{n} onay bekliyor', { n })`. Her dilin sözlüğü ayrı dosya (`locales/{en,de,fr,es,ru,ar}.ts`) ve yalnız seçilen dil `import()` ile yüklenir; Türkçe sözlük yok, kaynak metin kendisi. Çevirisi olmayan metin Türkçe görünür.
- Modül düzeyindeki sabitlerde `tx('…')` (yalnız işaret), çizimde `t(sabit)`. Denetim testi modül düzeyinde `t()` kullanımını yakalar (yükleme anında bir kez çalışıp dili kaçırır).
- `LanguageDirection`: `<html lang dir>` ayarlar; Arapçada MUI temasını `direction: 'rtl'` yapar ve emotion'a sağdan sola eklentisi takar. Dil değişince alt ağaç yeniden kurulur; böylece çizimde global `t()` çağıran her bileşen yeni dille çizilir.
- Sağdan sola eklentisi `src/i18n/rtl.ts` kendimiz yazdık (`stylis-plugin-rtl` kurulu değildi; yazılım indirilmez kuralı). Sol/sağ özellik adlarını, `text-align`/`float` değerlerini, 4 değerli `margin`/`padding`/`border-radius` kısaltmalarını çevirir.
- Diller: tr, en, de, fr, es, ru, ar.

**İşletme ayarı ve kişinin dili (sunucu)**
- Şema: `accounts.default_language` (varsayılan `tr`), `accounts.languages TEXT[]` (varsayılan yedisi), `memberships.language` (boş = işletmenin varsayılanı). Yeni tablo yok.
- Uçlar (`apps/api/src/accounts/languages.controller.ts`):
  - `GET /account/languages`: açık diller, varsayılan, kişinin seçimi, geçerli dil.
  - `PUT /account/languages` (yalnız hesap sahibi): varsayılan + açık diller. Varsayılan her zaman açık listeye eklenir. Kapatılan dili seçmiş üyelerin seçimi temizlenir. Denetim kaydı `account.languages_changed`.
  - `PUT /account/languages/me` (salt okunur hesapta da açık): kişinin kendi dili ya da `null`. Açık olmayan dil 400.
- `/me/access` cevabına `account.defaultLanguage`, `account.languages`, `myLanguage`, `language` (geçerli dil) eklendi.

**Ekranlar**
- Üst çubuktaki eski TR/EN düğmesi yerine dil menüsü (`components/shell/LanguageMenu.tsx`): açık diller kendi adlarıyla, "İşletmenin varsayılan dili", hesap sahibine "Dil ayarları" penceresi (varsayılan dil + açık diller). Seçim sunucuya yazılır; yazılamazsa bu cihazda geçerli kalır ve uyarı çıkar.
- Giriş/kayıt ekranlarında (AuthShell) dil seçici; seçim cihazda saklanır.
- Arapçada menü çekmecesi sağa geçer.
- Eski `panelLanguage.ts` (158 satırlık TR→EN eşlemesi, yerel depoda tutulan düğme) kaldırıldı; İngilizce çevirileri yeni sözlüğe aktarıldı.

**Sarılan yerler (birinci aşama kapsamı: 0 sarılmamış metin)**
- Kabuk: `PanelLayout.tsx` (menü verisi çizimde çevrilir), `components/shell/*` (NavMenu, TopBarTools, CommandPalette, HelpBubble, TourHost, PageGuideChip, PulseStrip, PanelNotFound, ShellCrumbs, ReleaseNotesBadge, ConversationEstimate, PanelIdentity), `lib/shellIndex.ts`, `lib/navDescriptions.ts` (⌘K açıklamaları).
- Ortak bileşenler: `components/` altındaki 46 dosyanın tamamı (common, ResponsiveTable, table/*, charts/*, EmailVerification, PhoneVerification, NotificationBell/Settings, ProfilePhotoEditor, QuietHours, ShiftIssues, personnel/*, assistant/*, inspections/InspectionFill, ui/* …).
- Giriş ve kayıt: `pages/auth/*` (giriş, kayıt, parola, davet, e-posta doğrulama/değiştirme, hesap seçimi).
- Hata ve boş durum metinleri (`ErrorAlert`, `EmptyState`, çevrimdışı metni, 404 sayfası) dahil.
- Kelime parçalarına bölünmüş cümleler (ör. "X sizi Y olarak ekibine davet etti") tek anahtarlı, yer tutuculu cümleye çevrildi; dil sırası farklı dillerde doğru kalsın diye.

**Denetim ve test**
- `apps/web/scripts/i18n-denetim.mjs`: sarılmamış metni TypeScript ağacından bulur. Kipler: alan tablosu + dil başına eksik sayısı (varsayılan), `--kapsam` (birinci aşama kapsamında sarılmamış varsa çıkış 1), `--dosya <yollar>`, `--anahtarlar <çıktı.json>`. Satır sonuna `// i18n-ignore` ya da üstüne `// i18n-ignore-next-line` yazarak bir metin bilerek dışarıda bırakılır.
- `apps/web/scripts/i18n-sar.mjs`: sarmayı otomatik yapar (`--kuru` ile önce ne yapacağını gösterir). İşlev içindeki metni `t()`, modül düzeyindekini `tx()` yapar, şablon dizgiyi yer tutuculu anahtara çevirir, içe aktarmayı ekler. Dosyada başka bir `t` adı varsa `t as translate` ile gelir.
- `src/i18n/i18n.test.ts`: her dilde kaynaktaki her anahtarın (statik `t/tx` + menü/modül/⌘K açıklamaları çalışma anında toplanan) çevirisi var mı, yer tutucular aynı mı; birinci aşama kapsamında sarılmamış metin var mı; modül düzeyinde `t()` var mı; dil yükleme, Türkçeye düşme, yer tutucu, sağdan sola çevirme.
- `src/pages/auth/authLanguage.test.tsx`: giriş ekranı dil seçici, cihazdaki seçimin uygulanması, Arapçada `dir="rtl"`.
- `apps/api/test/panel-languages.e2e-spec.ts`: 5 test (yardımcılar, varsayılanlar ve /me/access, kişinin seçimi, yalnız sahibin güncellemesi ve kapatılan dilin temizlenmesi, başka hesabın etkilenmemesi).

**Çeviriler**: 823 anahtar × 6 dil, hepsini ben yazdım (dış çeviri hizmeti yok).

## Test sonuçları

- Web tip denetimi (`tsc --noEmit`): temiz. Sunucu tip denetimi (8 GB yığın): temiz.
- Web testlerinin tamamı: **3388 testten 3386 geçti, 2 düştü** (341 dosya). Düşen ikisi ortak dalda da düşüyor ve bu dalın değişikliğiyle ilgisi yok: `design.test.tsx` sabit renk (#rrggbb; benim eklediğim satırlarda renk yok) ve `rehber.test.tsx` (başka ekiplerin eklediği 8 menü sayfasının turu yok).
- Panel dili testleri: `src/i18n/i18n.test.ts` 13/13 (6 dilde 823 anahtarın hepsi var, yer tutucular uyumlu; birinci aşama kapsamında 0 sarılmamış metin), `authLanguage.test.tsx` 3/3.
- Veritabanı testleri (PG 54451): `panel-languages` 5/5, `business-model` 8/8, `rls-coverage` geçti; toplam 16/16 (ortak daldaki rol şablonu düzeltmesi birleştirildikten sonra).
- Denetim betiği: `node scripts/i18n-denetim.mjs --kapsam` → "Birinci aşama kapsamında 0 sarılmamış metin."
- Değiştirilen başka ekip testi: `pages/panel/pos/posG4.test.tsx` eski TR/EN düğmesini arıyordu; yeni dil menüsüne göre iki satır güncellendi. `test/setup.ts` her testten sonra dili Türkçeye döndürür.

## Açık kalan

- İkinci aşama: sayfa gövdeleri (aşağıda).
- Tarih, saat ve sayı biçimi hâlâ `tr-TR` (ör. `toLocaleString('tr-TR')`); seçilen dile bağlanmadı. `useLanguage().locale` hazır, ikinci aşamada sayfa sayfa kullanılmalı.
- Satış ekranından gelen menü (`PosPanelMenu`, POS ekibinin dosyası) yalnız `en` bayrağını alıyor; dokunmadım, Türkçe dışındaki dillerde İngilizce gösterir.
- Rehber turlarının içeriği (`lib/tours/`) ve yardım metinleri Türkçe kaldı.
- Sunucudan gelen hata iletileri (API) Türkçe; panel bunları olduğu gibi gösterir.
- Davet ekranındaki kalın yazılan hesap/rol/e-posta artık düz metin (cümle tek anahtara alındı).
- Giriş ekranı tarayıcı diline kendiliğinden geçmez: ilk açılış Türkçe, kişi seçince o dil cihazda saklanır. (Tarayıcı diline geçmek test ortamında İngilizce açılıp mevcut testleri bozuyordu; ayrıca kullanıcıların çoğu Türkçe.)
- Kayıt formundaki sektör adları çevrilmiş görünür ama sunucuya Türkçe değer gider (bilerek; sektör veri olarak Türkçe kalsın).

## Riskler

- Kendi yazdığımız sağdan sola eklentisi küçük: `transform: translateX`, `background-position`, gölge yönü gibi değerleri çevirmez. Arapçada bazı ikon ve gölgeler ters kalabilir; gözle bakılmadı (tarayıcı denemesi yapmadım).
- Çeviri kalitesi: İngilizce, Almanca, Fransızca, İspanyolca iyi. **Rusça ve Arapçadan tam emin değilim**; özellikle Arapça sayı uyumu (ör. "{n} يوم") ve Rusça çoğul ekleri ("Сообщений: {n}" biçimiyle kaçındım) bir anadil konuşanına gösterilmeli. Menü terimleri (adisyon, cari, puantaj gibi Türkiye'ye özgü kavramlar) her dilde yaklaşık karşılıktır.
- Aynı Türkçe metin iki anlamda kullanılırsa tek çeviri alır (ör. "Market": hem modül mağazası menüsü hem kayıt sektörü; İngilizcede "Market", diğerlerinde bakkal/market anlamı seçildi).
- Dil değişince panel alt ağacı yeniden kuruluyor: açık form ve diyaloglardaki yazılmamış veri kaybolur. Dil seyrek değiştiği için kabul ettim.
- Kendi düzeltmem değil, birleştirmeyle gelen `role-templates.ts` düzeltmesi (yinelenen stok izinleri) yönetici duyurusundaki gibi ortak daldan alındı; kendi aynı düzeltmemi geri aldım.

## Süreç notları

- Bir kez `npx tsx` çalıştırdım; `tsx` paketini npm önbelleğine indirdi. "Yazılım indirilmez" kuralına aykırı; bir daha kullanmadım, betikler düz `node` ile çalışıyor.
- Sarma işini üç alt ekibe bölmek için açtığım alt ajan çağrıları iki kez reddedildi; kurala uyup başka yoldan denemedim, işi kendim yaptım.
- Veritabanı testleri bir ara her kayıtta 409 ile düşüyordu (ortak daldaki `role-templates.ts` hatası). Yönetici düzeltmesi birleştirildikten sonra yeniden koşuldu.

## İkinci aşama: sayfa gövdeleri

### Bir sayfayı sarmanın adımları
1. Önce bak: `node scripts/i18n-sar.mjs --kuru src/pages/panel/<dosya>.tsx` (kaç yer, ad çakışması).
2. Sar: `node scripts/i18n-sar.mjs src/pages/panel/<dosya>.tsx`.
3. Elle düzelt:
   - Cümle parçalara bölünmüşse (`{x}{' '}{t('adresine gönderildi.')}`) tek anahtara al: `t('{email} adresine gönderildi.', { email })`.
   - Sözcüğün başına/sonuna yapışık sayı ya da ad: yer tutucu yap.
   - Modül düzeyi sabit listeler `tx()` olur; çizildiği yerde `t(sabit)` ekle.
   - API'ye giden değerleri (durum kodu, sektör adı) sarma; yalnız ekranda görüneni sar. Gerekirse `// i18n-ignore`.
   - Tarih/sayı: `toLocaleString('tr-TR')` yerine `useLanguage().locale`.
4. `node scripts/i18n-denetim.mjs --dosya src/pages/panel/<dosya>.tsx` → 0 olmalı.
5. `npx tsc --noEmit -p tsconfig.json` ve sayfanın kendi testleri (testler Türkçe metin arar; Türkçe varsayılan olduğu için genelde değişmez).
6. Anahtarları dök: `I18N_DUMP=/tmp/k.json npx vitest run src/i18n/i18n.test.ts`; eksikleri altı sözlüğe ekle. `src/i18n/i18n.test.ts` eksik sayısını dil dil gösterir.
7. Alan bitince `PHASE1_SCOPE` (`scripts/i18n-lib.mjs`) listesine alanı ekle; böylece geri kayma testte yakalanır.

### Sarılmamış metin (alan alan, POS satış ekranı ve site hariç)

| Alan | Dosya | Sarılmamış metin |
|---|---:|---:|
| panel (kök dosyalar) | 106 | 5833 |
| panel/pos | 90 | 4899 |
| lib | 96 | 2792 |
| panel/finance | 34 | 2423 |
| panel/stock | 28 | 1878 |
| staff | 35 | 778 |
| panel/inspections | 9 | 501 |
| panel/person | 13 | 487 |
| panel/purchasing | 10 | 367 |
| panel/production | 6 | 333 |
| panel/ai | 8 | 331 |
| panel/sales-reports | 9 | 302 |
| panel/loyalty | 5 | 238 |
| panel/staffPayments | 3 | 228 |
| panel/accounting | 6 | 203 |
| panel/pano | 5 | 158 |
| panel/settings | 5 | 155 |
| panel/help | 3 | 145 |
| panel/market | 4 | 143 |
| panel/leave | 5 | 130 |
| panel/report-delivery | 2 | 116 |
| panel/support | 4 | 88 |
| legal | 3 | 77 |
| panel/account | 1 | 75 |
| privacy | 2 | 41 |
| panel/notifications | 1 | 34 |
| api | 5 | 25 |
| panel/bonus | 1 | 25 |
| routes.tsx | 1 | 9 |
| config.ts | 1 | 2 |
| **Toplam** | | **22816** |

`lib` içindeki 2.792 metnin çoğu rehber turları (`lib/tours/`) ve yardım içeriği; `panel (kök dosyalar)` `pages/panel/*.tsx` doğrudan altındaki sayfalar. Sayım `node scripts/i18n-denetim.mjs` ile; POS satış ekranı (`pages/pos`, kendi dil sistemi var), site, kiosk ve platform yönetimi sayılmadı.

### Tahmini iş
- Otomatik sarma sayfa başına dakikalar; asıl iş elle düzeltme ve çeviri.
- Bu turdaki ölçü: 932 metinlik birinci aşama ≈ 820 benzersiz anahtar; sarma + elle düzeltme ≈ yarım gün, 6 dile çeviri ≈ 1 gün.
- Panel gövdeleri ≈ 22.800 metin ≈ 12–15 bin benzersiz anahtar. Tek kişi için sarma 8–10 gün, çeviri (6 dil) 15–20 gün. Alanlara bölünüp 6–8 paralel ekiple ~1 hafta. Önerilen sıra: pano ve kişiler (en çok görülen), stok, finans, satın alma, raporlar, ayarlar; `panel/pos` (satış ekranı yönetimi, 4.899) ayrı ekip.
- Her ekip sonunda tek dosyalık sözlük çakışması olur; sözlük dosyalarını alanlara bölmek (`locales/de/stock.ts` gibi) ikinci aşamanın ilk işi olmalı.

## Ek: ikinci aşama hazırlığı (koordinatör isteği, 21 Ara)

- **Sözlük parçaları.**
  - Sözlük `src/i18n/locales/<dil>/<parça>.ts` düzenine geçti; birinci aşama `kabuk.ts` oldu (artık 895 anahtar).
  - Yükleyici `import.meta.glob` ile yalnız seçilen dilin parçalarını birleştiriyor.
  - Aynı anahtar iki parçada farklı çevrilirse `i18n.test.ts` düşüyor.
  - `i18n-sar.mjs` artık klasör alıyor ve `--alan <parça>` ile çevrilecekleri `src/i18n/cevrilecek/<parça>.json`'a yazıyor.
  - Yeni `i18n-parca.mjs`'in üç komutu var: `durum`, `eksik` ve `yaz`. `yaz` çevirileri parçaya yazar; boş çeviriyi, yer tutucu uyumsuzluğunu ve çelişkiyi reddeder.
- **Düşen test geçti.**
  - Ortak daldan gelen 16 yeni menü metninin çevirisi eklendi. "Hesaplar" artık günlük hesap ekranına gidiyor; çevirisi "Daily accounts" / "Tagesabrechnung" … oldu.
  - `ColumnMapper`, `AssistantPanel` ve `HelpBubble` sarıldı; bölünmüş cümleler birleştirildi.
  - Fransızcada "şube" kabuktaki çoğunluğa uyduruldu ("établissement").
- **Tarih ve sayı biçimi.**
  - `lib/format.ts` ve ortak bileşenlerdeki `tr-TR` sabitleri etkin dilin yerel ayarına bağlandı (`numberFormat`, `dateFormat`, `currentLocale`). Para birimi TL (₺) kaldı.
  - Sayfa gövdelerinde 180'i aşkın dosyada `tr-TR` sabiti duruyor; bunlar ikinci aşama ekiplerinin işi.
- **PosPanelMenu** yalnız İngilizceyi biliyordu. `en` özelliği kaldırıldı; bölüm adları `tx()` + `t()` ile kabuk sözlüğünden geliyor.
- **Yönerge:** `docs/kardo-ustunluk/06-dil-ikinci-asama.md`. İçinde adımlar, elle bakılacak durumlar, 60 terimlik 6 dilli sözlük, kalite denetimi ve 10 ekiplik alan tablosu var.
