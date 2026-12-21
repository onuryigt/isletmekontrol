# d-finans: panel dili ikinci aşama, finans alanı

Dal: `kardo/d-finans`. Alan: `apps/web/src/pages/panel/finance/` (37 kaynak dosya). Sözlük parçası: `finans`.

## Sonuç

- Sarılmamış metin: **başlangıç 2737, bitiş 0** (`i18n-denetim.mjs --dosya`, finans dosyalarının tümü).
- `node scripts/i18n-parca.mjs durum finans`: listede 0 anahtar. en, de, fr, es, ru ve ar dillerinin hepsinde 0 eksik. `cevrilecek/finans.json` silindi.
- Parça başına 1847 çeviri var, boş değer yok (`': '',` araması boş döndü).
- Web tip denetimi 0 hata verdi. `npx vitest run src/i18n src/pages/panel/finance` sonucu 16 dosya, 129 testin hepsi geçti.
- `origin/kardo/ustunluk` birleştirildi; finans klasörüne yeni metin gelmedi.
- Birleştirmeden sonra 10–14 anahtar `tur` parçasıyla farklı çevrilmişti, i18n testi bunu yakaladı. Bu anahtarlarda `tur` parçasındaki mevcut çeviri finans parçasına aynen alındı.

## Yapılanlar

- Metinler `t()`/`translate()` ile sarıldı. Modül düzeyindeki sabitler `tx()` ile işaretlendi ve çizildikleri yerde `t(X)` ile çevriliyor:
  - adımlar, filtreler, sekmeler, ay adları, COPY alanları, durum sekmeleri, vade seçenekleri, yönler (etiket ve ipucu), takvimler.
- Bölünmüş cümleler anlamlı yer tutucularla tek anahtara toplandı, ör. `{n} kalemin fiyatı son alıştan %{esik} ya da daha fazla sapıyor`.
  - Koşullu fiiller iki tam anahtara ayrıldı.
  - `{v}` gibi anlamsız yer tutucular kalmadı. Kullanılan adlar: `tutar`, `tarih`, `zaman`, `oran`, `n`, `liste`, `iban`, `ay`, `tur`, `guven`, `durum`.
- Görüntüdeki `toLocaleString('tr-TR')` çağrıları `currentLocale()` kullanıyor: BankAccounts kur, Corporate ve InvoiceLines.
  - Güven etiketinin küçük harfe çevrilmesi de etkin dile bağlandı.
  - Sıralama ve arama için kullanılan `localeCompare(…,'tr-TR')` ve `toLocaleLowerCase('tr-TR')` olduğu gibi bırakıldı.
- Lib'deki `*_LABEL[...]` eşlemeleri (CURRENCY, CONFIDENCE, LINE_STATUS, MATCH_KIND, INSTRUMENT, CHEQUE_STATUS, DUE_BUCKET, RESPONSE, INCOMING_STATUS, MATCH_BASIS, PARTY_TYPE, TAX_STATE, TREASURY_SOURCE) çizildikleri yerde `t()` ile sarıldı.
  - **Bu anahtarlar lib sahibinin (d-lib) parçasına aittir.** Sarma aracı yalnız finans dosyalarını taradığı için bir kısmı finans parçasına da düştü. İki parça aynı çeviriyi taşırsa çakışma olmaz; test bunu denetliyor.
- TreasuryPage'deki bağlantılı cümle, işaret yer tutucularıyla (`\u0001`/`\u0002`) tek anahtar olarak çevriliyor; bağlantılar parçaların arasına yerleştiriliyor.
- `PartyPlansTab` "Aralık" etiketi "Taksit aralığı" oldu. Ay adı "Aralık" ile aynı anahtarı paylaşıyordu ve yanlış çevriliyordu (December).
- CSV ve Excel düğme metinleri de `t()` ile sarıldı ("Excel" kabukta zaten vardı).
- `PARTY_IMPORT_COLUMNS` başlıkları yalnız `tx()` ile işaretlendi. Bunları çizen ImportDialog `../stock/common` içinde ve d-stok'a ait; orada `t(col.label)` gerekiyor.

## Araç boşluğu (s-dil için)

- `i18n-sar.mjs` ve `i18n-denetim.mjs` yalnız Türkçe harf içeren dizgileri, JSX metnini ve metin özniteliklerini görüyor. Türkçe harf içermeyen Türkçe dizgileri kaçırıyor:
  - örnekler: `'Gider ekle'`, `'vade'`, `'adet'`, `Row k="Tutar"`.
  - Bunları kendi tarayıcımla bulup elle sardım.
- Araç `tx()` sabitlerinin çizildiği yeri de sarmıyor. Diğer alanlarda da `t(X)` eksik kalmış olabilir.

## Paylaşılan dosyalar

Dokunulmadı: `kabuk.ts`, `src/i18n/index.tsx`, `scripts/i18n-*.mjs`, `lib/format.ts` ve başka ekiplerin parçaları ile dosyaları.

## Emin olunmayan çeviriler

Terim sözlüğünde olmayan ya da bağlama bağlı olanlar:

- **cari / hesap:** Rusçada "Счёт" hem banka hesabı hem fatura anlamına gelir. Arapçada "الحساب" hem cari hem banka hesabı için kullanılır; banka hesabı için "الحساب البنكي" yazıldı.
- **ciro:** Hasılat anlamında revenue / Umsatz / chiffre d'affaires / ventas / выручка çevrildi. Çek cirosunda endorsed / Indossiert / endossement / endoso / индоссамент / تظهير çevrildi. Bağlamdan seçildi, gözle bakılmalı.
- **senet:** "Note" (en), "Wechsel" (de) olarak çevrildi. İngilizcede tek başına not gibi okunabilir.
- **iskonto:** Almancada "Rabatt" yazıldı; "Skonto" da olabilir.
- **Hazine:** Almancada "Liquiditätsansicht/-summe" yazıldı.
- **Matrah:** "Net amount" / "Bemessungsgrundlage" / налоговая база / الوعاء الضريبي olarak çevrildi.
- **Muhtasar ve prim hizmet, Ba-Bs, tahakkuk fişi:** Türkiye'ye özgü beyanname adları, yaklaşık karşılıkla çevrildi.
- **Hesaplanan / İndirilecek KDV:** Almancada bilerek Umsatzsteuer / Vorsteuer kullanıldı; başka yerlerde MwSt. var.
- **Entegratör:** integrator / Integrator / intégrateur / integrador / Интегратор / المزوّد المتكامل.
- **taksit:** installment / Rate / versement / cuota / платёж / قسط. Rusçada sözlükteki ödeme karşılığıyla aynı.
- **eşleme / eşleşme:** fr/es'de association / asociación ile correspondance / correspondencia ayrımı yapıldı; mutabakat ile karışmasın diye.
- **karşılıksız çek:** ru "неоплата", ar "مرتجع".
- **Parti:** Okuma partisi "Batch / Stapel" olarak çevrildi. "(parti)" ve "← Partiler" ise stok partisi sayılıp Almancada "Charge" yazıldı; ikisi de okuma partisiyse "Stapel" olmalı.
- **`{ay} şirket`:** Yer tutucunun ay mı sayı mı olduğu belirsiz.
- **"Geri alındı":** Fransızcada "annulé" yazıldı, iptal ile karışabilir.
- **"Giren":** fr/es'de "Saisi par / Registrado por" (kaydı giren) olarak çevrildi.
- **e-Fatura:** ru/ar'da açıklamayla yazıldı: "e-Fatura (электронный счёт)" / "e-Fatura (فاتورة إلكترونية)".
- **Fiş / Çek:** Rusçada ikisi de "Чек"; bağlam ayırıyor.

Sözlüğe önerilen terimler: itiraz, entegratör, taksit, vade, eşleme/eşleşme, ciro (iki anlam), karşılıksız, matrah, sabit maliyet, ödeme sözü, kesim tarihi, irsaliye.
