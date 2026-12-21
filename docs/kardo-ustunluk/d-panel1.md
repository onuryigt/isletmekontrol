# d-panel1: panel dili ikinci aşama raporu

Dal `kardo/d-panel1`. Sözlük parçası `panel1`.

## Alan

- `apps/web/src/pages/panel/` kökünde adı `K`'den önce gelen dosyalar (Ack… – HrScorePage, `*Insights.ts` dahil).
- `pages/panel/inspections/` klasörünün tamamı.
- Yeni yardımcı: `pages/panel/i18nMark.tsx`. `withLink()` ve `LINK_MARK` ile cümle ortasına bağlantı bileşeni koyuyor; cümle tek anahtar olarak kalıyor. Şimdilik yalnız AnnouncementsPage kullanıyor.

## Sayılar

| | Başta | Sonda |
|---|---|---|
| `i18n-denetim --dosya` (46 dosya) | 2609 sarılmamış | 0 |
| `i18n-parca durum panel1` | – | 0 anahtar; 6 dilde 0 eksik |

- Sözlük parçası 1906 anahtar.
- Bitiş komutlarının hepsi temiz:
  - `i18n-denetim` 0;
  - `i18n-parca durum panel1` 0;
  - web tsc 0 hata;
  - `npx vitest run src/i18n` 21/21;
  - alanın testleri 52 dosya, 524 test geçti (birleşimden sonra son koşuda yalnız i18n testinde parça çakışması kalmıştı; aşağıda nasıl giderildiği var).
- `origin/kardo/ustunluk` (6b50da50) birleştirildi. Alanıma yeni dosya girmedi, var olan dosyalarım değişmedi.

## Yapılanlar

- **Bölünmüş cümleler tek anahtara toplandı.** Araç bazı yer tutucuları `{v}`/`{v2}` olarak adlandırmıştı; bunlar anlamlı adlarla değiştirildi (`{n}`, `{tarih}`, `{kisi}`, `{tutar}`, `{oran}`, `{sube}` …).
- **İsteğe bağlı ek cümleler ayrı anahtara alındı.** Örneğin "… arşivlendi." + "{n} plan durduruldu." ayrı anahtar. Geçti/kaldı gibi durum sözcükleri ayrı cümleler oldu.
- **ASCII-yalnız Türkçe metinler elle sarıldı.** Araç ç/ğ/ı/ö/ş/ü içermeyen metinleri görmüyor ("Soru", "Yok", "Onayla", `StatTile value`, `t()` değişkenlerinin içindeki metin vb.). Ayrı tarayıcılarla bulunup sarıldı.
- **`tx()` ve `lib/` sabitlerinin çizildiği yerler `t(X)` ile sarıldı.** Örnekler: `TABS`, `KEY_STATUS`, `PERIOD_LABEL`, `AUDIENCE_LABEL`, `ATTENDANCE_PRESETS`, `resultStatus().label`, `GROUP_LABEL`. Bu sabitlerin anahtarları d-lib'in parçasında olmalı. Benim parçama girenler başka parçada yoksa orada duruyor; d-lib eklerse çakışma testi aynı çeviriyi isteyecek.
- **`tr-TR` sabitleri etkin dile bağlandı.**
  - Sayılar `fmtNumber`, `numberFormat`, `currentLocale()` kullanıyor. Örnekler: BillingPage, billingInsights para biçimi, ApiAccessPage sayıları, AckRecordPrintPage tarih biçimi, denetim puanları, SurveySummaryDialog.
  - Arama için yapılan küçük harf eşlemesi (`toLocaleLowerCase('tr')`, `.replaceAll('ı','i')`) bilerek bırakıldı.
  - BonusSharePage'deki havuz giriş kutusu değeri (`toLocaleString('tr-TR')`, satır 195) bırakıldı: kutu bu biçimi geri ayrıştırıyor.
- **`inspections/fixtures.ts` sarılmadı.** Yalnız testlerin kullandığı veri olduğu için ilgili satırlara `// i18n-ignore: test verisi` eklendi.
- **Davranış değişikliği yok, testlerdeki Türkçe metinler aynı kaldı.**

## Çeviri

- 3 yardımcı (opus) çevirdi: en+de, fr+es, ru+ar. Yer tutucu ve boş değer denetimi sıfır hata verdi.
- Yardımcıların bildirdiği 4 parça anahtar sonradan koddan tek cümleye toplandı ("Hedefin {oran}'i · hedef {tutar}", "Dönemin %{pct}'i geçti", "PDF, JPEG, PNG ya da WebP; en fazla {n} MB.", "{n} kişi · {sure} net"). Bunların yeni çevirilerini ben yazdım.
- Birleşimden sonra finans, panel3, tur ve kabuk parçalarında aynı anahtarın farklı çevrildiği yerler çıktı (en 31, de 40, fr 42, es 49, ru 45, ar 58). Talimata göre var olan parçanın çevirisi alındı.

## Bağlam gerek

Kabukta bağlamlı anahtar desteği gelince ayrılmalı.

| Anahtar | Dosya | Kastedilen anlam | Şu anki çeviri (en) |
|---|---|---|---|
| İşlem | AttendanceRulesPage, inspections/FormsPage, PlanPage, QuestionBankPage | eylem sütunu (Actions) | Transaction (panel3'ten) |
| Kapalı | BranchModuleBatch | modül kapalı (Off) | Closed (panel3'ten) |
| Açık | BranchModuleBatch, BranchModulePolicy | modül açık (On/Enabled) | Open |
| Açık | inspections/InspectionsPage, InspectionDetailPage | açık denetim/görev | Open (doğru) |
| Puan | BonusPage | prim puanı (Points) | Points |
| Puan | inspections/InspectionDetailPage | denetim puanı (Score) | Points |
| Planlar | inspections/PlanPage, BonusPage | denetim takvimi (Schedules) / prim planları | Plans (tur'dan) |
| Kullan | AnnouncementsPage | şablonu kullan (Use) | Redeem (tur'dan) |
| Aktarıldı | BonusSharePage | prim paylaşımı kesinleşti/aktarıldı (Transferred/Finalized) | Imported (finans'tan) |
| Süresi geçen | AckDocumentDetailPage, AckDocumentsPage | son onay tarihi geçmiş (Overdue) | Expired (panel3'ten) |
| Yayında / Yayın | AckDocumentDetailPage, AckDocumentsPage | belge yayında (Published) | Live / Publishing (tur'dan) |
| Giriş / Çıkış | AttendancePanelPage | mesai girişi/çıkışı (Clock-in/out) | In / Out (finans'tan) |

## Emin olunmayan çeviriler

- "banka" (soru bankası): en "question bank", de "Fragenkatalog", ru "банк вопросов", ar "بنك الأسئلة".
- "İçerik özeti (SHA-256)": "hash" olarak çevrildi (Content hash / Inhalts-Hash / хеш содержимого). Ar'da "ملخص المحتوى" kaldı.
- Şirket türleri yaklaşık karşılık: Adi ortaklık, Şahıs, Şahıs şirketi, Limited şirket. Yine yaklaşık: "vergi levhası", İl/İlçe, "T.C. kimlik numarası".
- "çalışma saatleri": de'de kişi için "Arbeitszeiten", şube için "Öffnungszeiten"; açılış saati mi kastediliyor, doğrulanmalı.
- "Yeni satışlara kapalı." (plan/modül kataloğu bağlamı belirsiz). "Alınamadı" (tur'un çevirisi alındı).
- "{gun} net ciro": `{gun}` gün adı olduğu varsayıldı.
- "{tur}, {n} kredi": de "Guthaben" çoğulu biraz katı.
- Çoğul: ru "{n} баллов" 1–4 için dilbilgisi olarak yanlış; ar'da da sayı uyumu var. Kodda çoğul motoru yok.
- ru'da cinsiyeti bilinmeyen kişi için "признал(а)", "Не пришёл (не пришла)" kalıpları kullanıldı.
- es'de "onay = aprobación" sözlüğe uyuyor; duyuru/belge "okundu onayı" için "confirmación" daha doğal olabilir.

## Terim sözlüğüne öneri (yardımcılardan)

| Türkçe | Öneri |
|---|---|
| mola hakkı | break allowance / Pausenkontingent / лимит перерывов / حصة الاستراحة |
| soru bankası | question bank / Fragenkatalog / banque de questions / banco de preguntas / банк вопросов / بنك الأسئلة |
| havuz | pool / Topf / cagnotte / fondo / пул / المجمع |
| kademe | tier / Stufe / palier / nivel / уровень / مستوى |
| hakediş | earning / Anspruch / montant dû / importe devengado |
| itiraz | dispute (finans: Dispute) |
| denetçi | inspector |

## Araç açıkları (ortak betikler için not)

- `i18n-sar`/`i18n-denetim` yalnız Türkçe harf içeren metni sayıyor.
- JSX'te `value` niteliği metin sayılmıyor; `StatTile`/`Meter` gibi bileşenlerde gösterilen metin kaçıyor.
- `t()` değişken nesnesinin içindeki metin taranmıyor.
- `tx()` sabitinin çizildiği yer denetlenmiyor.
- `sar` cümleyi parçalara bölebiliyor ve `{v}` adları üretiyor.

## Yapılmayanlar

- Bağlamlı anahtar ayrımı. Kabuk desteği bekleniyor; yukarıdaki tablo hazır.
- `lib/` sabitlerinin anahtarlarını d-lib parçasına taşımak (benim alanım değil).
