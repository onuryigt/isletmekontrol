# d-kabuk: kabukta dil kapanışı

Dal: `kardo/d-kabuk` (taban `origin/kardo/ustunluk`; teslimden önce ortak dal yeniden birleştirildi). Görev: `12-onarim-ve-kabuk.md` d-kabuk bölümü (1–7) ve koordinatörün ek işleri (8–9).

| Madde | Önce | Yapılan (dosya) | Sonuç |
|---|---|---|---|
| 1. Turlar çeviriden geçmiyor | Tur başlığı, adım başlığı/metni, özet `t()`'siz; `PageGuideChip`'te "Rehber · ~N dk", "Tekrar izle", "Devam et", "Atla", balonda "Bitir" sarılmamış | `components/shell/tourText.ts` (`localizeTour`, `tourTitle`); `TourHost.tsx`, `PageGuideChip.tsx`, `HelpBubble.tsx` (tur adı + sayfa adı/grubu/açıklaması), `TopBarTools.tsx` (yardım menüsü), `CommandPalette.tsx` (⌘K: "Bu sayfanın turunu başlat: <çevrilmiş ad>"; arama satır başlığına baktığı için çevrilmiş adla da bulunur; "Eylemler"/"Ayarlar" bölüm adları) | Tur metni etkin dilde |
| 2. Tur hedefleri dile bağlı | `[aria-label="Süzgeçler"]`, `nav[aria-label="Ana menü"]` Türkçe dışı dilde bulunmuyor | `tourText.ts` `tourTargetCandidates` / `findTourTarget`; `TourHost` hedefi bununla arar. `aria-label`, `title`, `placeholder`, `alt` değerleri çevrilir; `=`, `~=`, `\|=` doğrudan, `^=`/`$=` değerle başlayan/biten anahtarların çevirilerinin ortak başı/sonu, `*=` yalnız değer anahtarsa; tek/çift tırnak, kaçışlı tırnak, `i`/`s` bayrağı. Önce çevrilmiş seçici, bulunamazsa Türkçe seçici. Türkçede seçici aynen. Tur dosyalarına dokunulmadı | Hedef her dilde bulunur |
| 3. Fiş basımı metinleri | `lib/printRender/` 212 metin sayımda | `scripts/i18n-lib.mjs` `SKIP_DIRS`'e eklendi, nedeni yorumda | Sayım dışı |
| 4. Sahibi belirsiz anahtarlar | — | Statik anahtarlarda eksik yok (kabuğun yeni 18 anahtarı `kabuk.ts`'e altı dilde yazıldı). Kabuk bileşenindeki `GROUNDING_TEXT` (`components/assistant/AnswerSources.tsx`) `tx()` ile işaretlendi | Aşağıda liste |
| 5. Sayfa gövdesi dışı metinler | MUI'nin kendi metinleri (tablo sayfalama "Rows per page", "of", sayfalama düğme adları, Autocomplete "No options"/"Clear"…) her dilde İngilizce; belge başlığı her dilde Türkçe | `i18n/index.tsx` `LanguageDirection`: MUI yerel ayarı (`trTR`, `enUS`, `deDE`, `frFR`, `esES`, `ruRU`, `arSA`) etkin dile bağlandı; uygulamanın varsayılan belge başlığı (`APP_TITLE`) etkin dilde, sayfanın kendi başlığına dokunulmaz. Geniş denetimin kabukta bulduğu sarılmamış metinler sarıldı: `PhoneVerification`, `ResponsiveTable` (Artan/Azalan), `AssistantPanel`, `InspectionFill`, `NavMenu` ("Yeni", "Her yerde ara (Ctrl+K)"), `TopBarTools` ("Ara"), giriş ekranları ("Panele git", hesap seçimi alt başlığı) | Tamam |
| 6. Arapça sağdan sola | Tur balonu ve vurgu kutusu `sx` ile `left` alıyordu: rtl eklentisi `left`'i `right`'a çevirdiği için balon ve vurgu hedefin aynasına düşüyordu; ortadaki balon (`left: 50%` + `translate(-50%)`) ekran dışına kayıyordu. Turda ←/→ yönü sabit; ⌘K'daki sayfa oku aynalanmıyordu | `TourHost.tsx`: konum `style` ile (ekran koordinatı), sağdan solda balon hedefin sağ kenarına hizalanır (`balloonPosition(rect, dir)`), oklar yer değiştirir; `CommandPalette.tsx` ok simgesi `scaleX(-1)`. Kırıntı ayracı `›` Unicode'da aynalanan karakter, değişiklik gerekmedi | Testle gösterildi |
| 7. fr bölünmez boşluk çelişkisi | — | `i18n-lib.mjs` `sameTranslation`: çelişki karşılaştırmasında U+00A0/U+202F düz boşlukla eşit (`readLanguage` ve `i18n-parca yaz`); çeviriler değişmedi | Test: "parçalar arası çelişkide bölünmez boşluk … eşit sayılır" |
| 8. Bağlamlı anahtar | Yok | `i18n/index.tsx` `splitContext`, `t()`/`useLanguage().t` önce tam anahtar, yoksa bağlamsız çeviri, yoksa Türkçe (etiket atılır); `hasTranslation`. `i18n-lib.mjs` `splitContext` (aynı kural); `i18n-parca eksik` bağlamlı anahtarı bağlamsız çevirisiyle ipucu olarak yazar; `i18n-sar` bu biçime uyan metni sarmaz, uyarır; `i18n-denetim` bağlamlı anahtar sayısını yazar. `06-dil-ikinci-asama.md`'ye "Bağlamlı anahtar" bölümü | Sayfalarda kullanılmadı (görev gereği) |
| 9. Türkçe harfsiz metin | Denetim "Kapat", "Gider ekle", `Row k="Tutar"`, `{x ? 'Açık' : 'Kapalı'}` ve `tx` sabitinin `t()`'siz çizildiği yeri saymıyordu | `i18n-denetim --genis` (ayrı kip; `--dosya` ile de): `i18n-lib.mjs` `looksVisibleWide`, `destinationOf`, `txConstantsOf(Tree)`; ölçüt yorumda | Varsayılan sayım ve birinci aşama bekçisi değişmedi |

## Bağlamlı anahtar kuralı

Yalnız SON `|` ayırıcıdır; sonrası 1–24 karakter, boşluksuz, küçük harfli etiket (harfle başlar; harf, rakam, tire); `|`'dan önceki metin boş değil ve boşlukla bitmez. `'Nakit | Kart'`, `'Nakit|Kart'` metindir. Sözlükte bağlamlı anahtar ayrı anahtardır: test, denetim ve eksik listesi tam anahtara bakar (kendi çevirisini ister); bağlamsız çeviriye düşüş yalnız çalışma anında.

## Geniş denetim (`--genis`) ölçütü

Metnin gideceği yere bakılır: JSX çocuğu (koşul, `||`, `??`, `&&` üstünden) ya da görünür öznitelik/nesne alanı (`label`, `title`, `aria-label`, `placeholder`, `helperText`, `alt`, `tooltip`, `primary`, `secondary`, `message`, `emptyText`, `subtitle`, `k`, `note`, `empty`, `allLabel`, `noOptionsText`, `legend`, `loadingText`, `labelRowsPerPage` …). Değer: harf içerir; adres, yol, camelCase, snake/kebab, BÜYÜK_SABİT/kısaltma, rakamla başlayan, tarih biçim dizgisi dışarıda; boşluklu söz öbeği ya da büyük harfle başlayan sözcük (JSX çocuğunda ≥3 harfli küçük harfli sözcük de). Ayrıca dosyada tanımlı ya da adıyla içe aktarılmış `tx()` sabitinin `t()`'siz çizildiği yer (`{DURUM[x]}`); `.map((o) => o.label)` gibi dolaylı kullanım izlenmez. Finans örneklemesinde (124 ek bulgu) yanlış alarm görülmedi.

`node scripts/i18n-denetim.mjs --genis` (ortak dal birleştirildikten sonra) — alan / varsayılan sayım / geniş sayım:

| Alan | Varsayılan | Geniş |
|---|---:|---:|
| panel/pos | 5050 | 5208 |
| panel (kök dosyalar) | 4165 | 4330 |
| panel/stock | 2012 | 2085 |
| lib | 1885 | 1889 |
| staff | 888 | 910 |
| panel/inspections | 537 | 556 |
| panel/person | 487 | 499 |
| panel/production | 423 | 445 |
| panel/purchasing | 398 | 431 |
| panel/sales-reports | 370 | 376 |
| panel/franchise | 281 | 282 |
| panel/accounting | 229 | 241 |
| panel/network | 227 | 236 |
| panel/settings | 189 | 236 |
| panel/staffPayments | 231 | 236 |
| panel/pano | 186 | 190 |
| panel/training | 146 | 156 |
| panel/market | 150 | 153 |
| panel/help | 145 | 148 |
| panel/leave | 130 | 131 |
| panel/report-delivery | 124 | 126 |
| panel/account | 120 | 122 |
| panel/iletisim | 107 | 110 |
| panel/support | 93 | 98 |
| legal | 77 | 77 |
| panel/notifications | 45 | 49 |
| privacy | 41 | 41 |
| public | 37 | 40 |
| panel/finance | 0 | 36 |
| api | 25 | 26 |
| panel/bonus | 25 | 25 |
| panel/access | 14 | 14 |
| routes.tsx | 9 | 9 |
| panel/loyalty | 0 | 6 |
| panel/ai | 0 | 5 |
| config.ts | 2 | 2 |
| components, i18n, auth | 0 | 0 |
| **Toplam** | **18.848** | **19.524** |

(Bu sayım d-finans, d-panel3 birleşmiş; diğer d-ekipleri henüz birleşmemiş tabanda.)

## 4. Sahibi belirsiz anahtarlar (rapor)

Statik `t('…')` anahtarlarında çevirisi olmayan kalmadı. Ancak sayfalarda `t(SABIT[x])` ile çizilen ve değerleri `tx()` ile işaretlenmemiş (bu yüzden anahtar sayılmayan, çevirisi de olmayan) `lib` sabitleri var; çevirileri sahibinin (d-lib) parçasına girmeli:

- `lib/ai.ts`: `CATEGORY_LABEL`, `COST_LABEL`, `MODEL_TASK_LABEL`, `TOPIC_LABEL`
- `lib/treasury.ts`: `CHEQUE_STATUS_LABEL`, `CONFIDENCE_LABEL`, `CURRENCY_LABEL`, `DUE_BUCKET_LABEL`, `INSTRUMENT_LABEL`, `LINE_STATUS_LABEL`, `MATCH_KIND_LABEL`, `TAX_STATE_LABEL`, `TREASURY_SOURCE_LABEL`
- `lib/ebelge.ts`: `INCOMING_STATUS_LABEL`, `MATCH_BASIS_LABEL`; `lib/ledger.ts`: `PARTY_TYPE_LABEL`; `lib/stock2.ts`: `LINE_STATUS_LABEL`; `lib/staffPayments.ts`: `CATEGORY_LABEL`
- `lib/format.ts`: `LEAVE_TYPE_LABEL`, `SHIFT_REQUEST_STATUS`, `LEAVE_STATUS` — `kardo/d-lib` dalı bunları zaten `tx()` ile işaretlemiş; çakışmasın diye bu dalda dokunulmadı.
- `pages/panel/pos/posNav.tsx` `POS_NAV_GROUP` (menü verisi, çalışma anında toplanıyor) ve `pages/pos/ConnectionIndicator.tsx` `CONN_LABEL` (satış ekranı, kapsam dışı).

`lib/guides.ts`'teki çekirdek turlar (`CORE_TOURS`: "Panelde gezinme" vb.) henüz sarılmamış; d-lib'in işi. Kabuk bunları çizim anında `t()`'den geçiriyor, çeviri gelince kendiliğinden görünür. Menüden türeyen kısa tanıtımın metni (`introTourFor`, şablon dizgi) de d-lib'de.

## Davranış değişiklikleri

- Türkçede de MUI'nin kendi metinleri artık Türkçe (önce İngilizce kalıyordu: "Rows per page", "No options", sayfalama düğmelerinin "Go to next page" adı). Sayfanın verdiği etiket öncelikli.
- Tur balonu sağdan sola düzende hedefin sağ kenarına hizalanır; turda ← ileri, → geri.
- Yardım balonunda sayfa adı, grubu ve açıklaması etkin dilde.

## Yapılmayanlar

- Hata sınırı (ErrorBoundary): panelde hiç yok (rota `errorElement` de yok); yeni bileşen eklemek bu işin dışında, çevrilecek metin yok.
- Ortak snackbar/bildirim yardımcısı yok; tarih seçici bileşeni (`@mui/x-date-pickers`) kullanılmıyor.
- Rehberler sayfasındaki bölüm adları (`TOUR_SECTIONS`) sayfa gövdesi (d-genel/`pages/panel/help`), kabuk değil.
- Bağlamlı anahtarın sayfalarda kullanımı (görev gereği sonraki tarama ekibine).

## Emin olunmayan çeviriler

- ar: "~{n} د" (dakika kısaltması), "جارٍ الاستماع…"; ru: "Слушаю…".
- fr: iki noktadan önce `kabuk.ts`'in düz boşluk düzeni izlendi.

## Sınama

- `npx tsc --noEmit -p tsconfig.json` (web): temiz (son birleştirmeden sonra da).
- `npx vitest run src/i18n src/components src/test src/lib/rehber.test.tsx src/design/design.test.tsx src/pages/panel/kabuk2.test.tsx src/lib/phase51.test.ts src/pages/panel/phase51.test.tsx src/pages/panel/ReceiptTour.test.tsx`: 15 dosya, 149 test geçti.
- `npx vitest run src/i18n/shellLocale.test.tsx`: 3 test geçti.
- Yeni testler: `components/shell/tourText.test.tsx` (İngilizce ve Arapçada tur hedefi bulunur; çeviri yoksa ve sayfa Türkçe kaldıysa Türkçe seçiciye düşülür; tırnak/kaçış/`^=` `$=` `*=`; balon İngilizce başlıkla açılır; sağdan solda balon/vurgu konumu ve ok tuşları), `i18n/shellLocale.test.tsx`, `i18n/i18n.test.ts` (bağlamlı anahtar, geniş kip, printRender, bölünmez boşluk).
- Bütün web testleri (`npx vitest run`, ortak dal `3d403865` birleştirildikten sonra): 372 dosya, 3606 test; 2 düştü:
  - `i18n.test.ts` › "de: aynı anahtar iki sözlük parçasında farklı çevrilmemiş": yeni birleşen `genel`/`panel2` parçası "Bitir"i „Beenden“ çevirmiş, kabuk „Fertig“. Kabuk birleşenin çevirisini benimsedi; yeniden koşuda geçti.
  - `pages/panel/pos/posCatalogExtras.test.tsx` › "yeni ürün: kilogram, iç barkod üretimi …": tam koşuda 15 sn süre sınırını aştı; tek başına koşunca geçti (d-pos1 alanı; yük altında yavaşlık, kabuk değişikliğiyle ilgisi görülmedi).
  - Düzeltmeden sonra `npx vitest run src/i18n src/pages/panel/pos/posCatalogExtras.test.tsx`: 3 dosya, 53 test geçti.
