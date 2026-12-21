# d-tur: dil ikinci aşaması (rehber turları, fiş çizimi, sadakat, yapay zekâ)

Dal: `kardo/d-tur` (taban `origin/kardo/ustunluk` `c098dec0`; teslimden önce yeniden birleştirildi, yeni giriş yok). Sözlük parçası: `tur`.

## Sayılar

| Klasör | Başlangıç | Bitiş |
| --- | ---: | ---: |
| `lib/tours/` (14 dosya) | 1.427 | 0 |
| `pages/panel/loyalty/` (7 dosya, test hariç) | 583 | 0 |
| `pages/panel/ai/` (10 dosya, test hariç) | 379 | 0 |
| `lib/printRender/` (4 dosya, test hariç) | 212 | 212 (aşağıda, yapılmadı) |
| **Toplam** | **2.601** | **212** |

Test dosyaları (`*.test.tsx`) denetim kapsamı dışında; Türkçe kaldı.

Çevrilecek anahtar: 1.726. Dil başına eksik: en 0, de 0, fr 0, es 0, ru 0, ar 0. `cevrilecek/tur.json` silindi. Boş çeviri 0.

## Yapılanlar

- Araçla sarma, sonra elle: bölünmüş cümleler tek anahtara toplandı (ör. `{toplam} üyeden ilk {n} gösteriliyor…`, `Asistan şu an {saglayici} anahtarınızla, {model} modeliyle çalışıyor.`, `{asistan} hesabınıza bağlanmak istiyor`); değişken adları anlamlı yapıldı (`{tarih}`, `{tutar}`, `{n}`, `{kredi}`…); sayılar `fmtNumber` ile biçimlendi.
- Denetimin yakalamadığı ASCII metinler (ör. `Pazar`, `Cuma`, `Taslak`, `Reddedildi`, `Slider`, `Evet`, `Kasada`, tur `section` ve `TOUR_SECTIONS` adları) de sarıldı.
- Sabit listeler `tx` ile işaretlendi, sayfada çizildikleri yerde `t()` eklendi (`RED_LABEL`, `KIND_LABEL`, `AUDIENCE_LABEL`, `PAY_LABEL`, `DELIVERY_LABEL`, `CAMPAIGN_LABEL`, `AUTO_LABEL`, `DAYS`, `GUIDES`, `STATUS`, `RETURN_TEXT`, `PRESETS`, `SWITCHES`, `STATUS_OPTIONS`). Başka alanın `lib` sabitleri (`MODEL_TASK_LABEL`, `COST_LABEL`, `CATEGORY_LABEL`) çizim yerinde `t()` ile sarıldı; anahtarları d-lib'in parçasında olmalı.
- `toLocaleString('tr-TR')` → `currentLocale()` (`AiCreditPurchase`, `OwnKeyCap`, `OwnKeysCard`).
- `lib/tours/partB.ts`: `exportStep` modül düzeyinde çağrıldığı için `t()` → `tx()`.
- Tur dosyalarındaki CSS seçici sabitleri (`[aria-label="Süzgeçler"]` gibi) `// i18n-ignore` ile işaretlendi.

## Yapılmayanlar ve yöneticinin bilmesi gerekenler

1. **`lib/printRender/` (212) sarılmadı.** Dört dosya `apps/api/src/pos/printing/` dosyalarının birebir kopyası ("Elle değiştirmeyin"; `sync.test.ts` farkı yakalar). Basılan fişi sunucu çiziyor; ne `t()` ne `// i18n-ignore` yalnız web tarafında eklenebilir, API dosyası bu ekibin değil. Öneri (s-dil): `i18n-lib.mjs` `SKIP_DIRS`'e `lib/printRender/` eklensin; basılı fiş dili ayrı iş.
2. **Turlar ekranda henüz Türkçe görünür.** `components/shell/TourHost.tsx` (`{tour.title}`, `{s.title}`, `{s.text}`, `{tour.summary}`), `PageGuideChip.tsx` ve `HelpBubble.tsx` tur metnini `t()` olmadan çiziyor. Anahtarlar ve çeviriler hazır; kabuk sahibi çizim yerine `t()` eklemeli (ayrıca Rehberler sayfasında `section` adları).
3. **Tur hedef seçicileri dile bağlı.** Birçok adım `main [aria-label="…"]` ile hedefleniyor (`types.ts` `MENU` = `nav[aria-label="Ana menü"]` dahil). Sayfalardaki `aria-label` artık çevrildiği için Türkçe dışı dillerde bu adımlar (çoğu `optional`) atlanır ya da balon ortada açılır. Davranış değiştirme yasağı nedeniyle dokunulmadı; kalıcı çözüm `data-tour` çapaları (sayfa sahipleri + kabuk).
4. Ortak dosyaya dokunulmadı.

## Emin olunmayan çeviriler

- Tüm diller: "marş adları" (mutfakta sonraki servisi başlatma) ve "Zil numarası"; "Ödenmez" (ödeme yöntemi adı, çevrilmiş); "denetim kaydı" (yapay zekâ yazma kaydında "audit log" anlamında, terim sözlüğündeki "inspection" değil); "Turlar" (mutabakat turu = round; sayfa rehberi turu değil); "Geri çağırmalar" (parti geri çağırma; fr "Rappels" hatırlatmalarla çakışabilir); "Hikâye"/"Slider" (uygulama içi story); "Hakediş"; "Royalty"; "muhtasar ve prim hizmet"; "son {tarih}"; tek başına parçalar ("Bu ay (", " gün", "Düşen:").
- en/de: "Belge okuma"/"Fatura okuma" (de „Belegerkennung“/„Rechnungserkennung“), "Hazır sorular"; abonelik "plan" (de „Tarif“); "Teslim" (de „Übergabe“) ile "Paket" (de „Lieferung“) yakınlığı.
- fr: kabuk.ts iki nokta ve « » içinde düz boşluk kullanıyor, bu parça 5. bölüme uyup bölünmez boşluk (U+00A0) kullandı; birleştirmede birinin seçilmesi gerekir. "Damga (×100 kuruş girilir)".
- es: "prim" için kabuk "incentivos" kullanıyor, burada sözlükteki "prima".
- ru/ar: genel olarak emin değilim (birinci aşamadaki gibi). Özellikle "Kredi" ar «الرصيد» (bakiye ile aynı sözcük), "Entegratör", "Kör sayım", "Bırak", "Hedef". Rusçada sayı sonrası çoğul için "Визитов: {n}", "дн." gibi sayıdan bağımsız kalıplar kullanıldı.
- Terim sözlüğüne öneri: damga (stamp / Stempel / tampon / sello / штамп / ختم), ödül (reward / Prämie… / награда / جائزة), hikâye, geri çağırma, entegratör.

## Sınama

- `node scripts/i18n-denetim.mjs --dosya <lib/tours, loyalty, ai dosyaları>` → 0 sarılmamış metin. (`lib/printRender` → 212, yukarıda.)
- `node scripts/i18n-parca.mjs durum tur` → 0 anahtar, her dilde 0 eksik.
- `npx tsc --noEmit -p tsconfig.json` (web) → 0 hata.
- `npx vitest run src/i18n` → 1 dosya, 21 test geçti.
- `npx vitest run src/pages/panel/ai src/pages/panel/loyalty` → 3 dosya, 38 test geçti.
- `npx vitest run src/components/shell/tourOptional.test.tsx src/lib/phase51.test.ts src/lib/rehber.test.tsx src/pages/panel/phase51.test.tsx src/pages/panel/pos/posLoyalty.test.tsx` → 5 dosya, 52 test geçti.
