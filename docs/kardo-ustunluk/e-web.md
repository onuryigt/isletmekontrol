# e-web · Beşinci dil denetiminin açıkları (web tarafı)

Görev: `16-dil-acik-kapatma.md` "Ekip e-web". Dal `kardo/e-web`. Kaynak rapor `denetim5/denetim5-dil.md`. Hüküm "Biz" (denetim 5) bu işlerle sağlamlaştı; Kardo tarafına bakılmadı (görev yalnız bizim taraf).

| Madde | Açık | Önce | Yapılan (dosya) | Sonuç |
|---|---|---|---|---|
| 1 | ⌘K Rusça ve Arapçada çalışmıyor | `fold()` `[^a-z0-9]` dışını siliyordu; Kiril/Arap sorgu boşalıp ilk 6 sayfa geliyordu | `lib/shellIndex.ts` `fold()`: Türkçe katlama aynen, sonra NFD + birleşik işaret (`\p{M}`) ve tatweel silme, `[^\p{L}\p{N}]` (ё→е, hareke ve hemze işaretleri düşer, é→e). `matchScore`: boş sorgu her şeyle, harfsiz sorgu (`!!!`) hiçbir şeyle eşleşir. Test `lib/shellIndexDil.test.ts`: yedi dilde (tr + altı dil) çevrili menüden üç sayfa, ad yazınca ilk sırada, ilk sözcükle de bulunur; anlamsız sorguda (Latin, Kiril, Arap) sonuç boş | Kapandı |
| 2 | Sarılmamış öznitelik metinleri | Betik `label="KDV"` gibi düz öznitelik dizgisini saymıyordu | `scripts/i18n-lib.mjs`: iki kipte de `label`, `placeholder`, `title`, `aria-label`, `helperText`, `alt` özniteliğine doğrudan yazılan düz dizgi sayılır. Dışarıda kalan: tek parça adres/yol, harfsiz değer, rakamlı ve küçük harfsiz örnek kod (`EGT-2027-XXXXXXXX`), Intl biçim dizgisi (`dd.MM.yyyy`, `HH:mm`), kısaltma/birim listesi (`API, CSV, IBAN, QR, POS, PDF, …, °C`). Kural yeni bulguları da çıkardı: 12 yerin yanında giriş/kayıt sayfalarında 4 `E-posta`, `EInvoicePage` başlığı `e-Belge`, `MobileAppPage` iki yer tutucu (`https://… ya da /menu`). Toplam 19 yer sarıldı (`pages/auth/*`, `PeopleDialogs`, `SetupWizard`, `person/AccountTab`, `support/SupportThread`, `ReceiptDetail`, `finance/EInvoicePage`, `finance/InvoiceFormDialog`, `pos/SetupWizard`, `CountsPage`, `stock/SettingsPage`, `pos/PromotionEditor`, `loyalty/MobileAppPage`). Betik testi `i18n/i18n.test.ts` (örnek dosyaya öznitelik satırları eklendi) | Kapandı; iki kipte 0 |
| 3 | Sabit `'tr-TR'` biçim (11 yer + ses tanıma) | Sayı/tarih Türk yazımıyla sabit | `numberFormat`/`dateFormat`: `PosReceiptActions`, `posAgent` (4), `pos/PosLoyaltyProgramPage` (3), `pos/KitchenPanel` (`date`), `pos/CatalogExtras`. `BonusSharePage`: alan değeri ve yer tutucu `amountInput()` ile etkin dilde; `lib/bonusShare.ts` `kurusFromInput` etkin dilin binlik/ondalık ayırıcısını ve Arap-Hint rakamlarını okur (Türkçede davranış aynı). `AssistantPanel` ses tanıma `speechLocale()` (etkin dil; Arapçada `ar-SA`). Bekçi `i18n/sabitYerel.test.ts`: `pages/panel` ve `components` altında yeni sabit `'tr-TR'` düşer; harf katlama/sıralama (`toLocaleLowerCase/UpperCase`, `localeCompare`, `Intl.Collator`) gerekçeli izinli, satır izni listesi boş. Test `i18n/dil5Bicim.test.ts` | Kapandı |
| 4a | `LanguageMenu` "kısmen çevrilidir" uyarısı | Yanlış bilgi | Cümle kaldırıldı; kalan: "Kapattığınız dili seçmiş kişiler varsayılan dile döner." (yeni anahtar) | Kapandı |
| 4b | `languages.ts` eskimiş yorum | `locales/<dil>.ts` | `locales/<dil>/<parça>.ts` | Kapandı |
| 4c | Fiziksel yön | `PayEstimatePage` `paddingLeft` | `paddingInlineStart`. Panel + `components` taraması (çok satırlı `style={{…}}` dahil): başka yalnız `TourHost.tsx:146` (ekran koordinatı, doğru). `sx`/emotion zaten stylis çeviricisiyle dönüyor | Kapandı |
| 4d | `Fiş|belge` en "Voucher" | Var olan çeviriyi değiştirmek ortak kurala ters (b-son tekleştiriyor) | Tek kullanım yeri `accounting/JournalTab.tsx` yeni bağlamlı anahtara geçti: `Fiş|yevmiye` → en Entries, de Buchungen, fr Écritures, es Asientos, ru Проводки, ar القيود. Türkçe görünüm aynı ("Fiş") | Kapandı |
| 5 | `Accept-Language` | İstemci dil göndermiyordu | `api/client.ts` `baseHeaders()` (tek yer): `request`, `download`, `upload` hepsi etkin dili gönderir. Sunucu iletisi zaten olduğu gibi gösteriliyordu. Çevrilmiş iletiye hazırlık: 401'de `/hatalı/` Türkçe metin denetimi tek başına kalsaydı çevrilmiş giriş hatası "oturum düştü"ye dönerdi; artık oturumsuz istekte Türkçe dışı panelde sunucunun iletisi korunur (Türkçede davranış bayt bayt aynı). Test `api/clientDil.test.ts` | Kapandı |

Yeni anahtarlar yalnız yeni parçada: `i18n/locales/<dil>/dil5.ts` (6 dil × 8 anahtar). Var olan çevirilerin hiçbiri değişmedi.

## Yapılmayanlar
- `CommandPalette.tsx:128` eylem satırlarının arama sözcükleri Türkçe sabit (`'tur rehber yardım yenilik destek'`); görevde yoktu. Eylemler çevrili başlıklarıyla zaten bulunuyor.
- Satış ekranı (`pages/pos/liveStream.ts`) kendi `fetch`'ini kullanıyor ve ayrı dil altyapısında; `Accept-Language` eklenmedi (kapsam dışı yüzey).
- Sözlükte artık kullanılmayan iki anahtar duruyor (`Fiş|belge`, eski LanguageMenu cümlesi); ortak kural gereği silinmedi.

## Sınama
- `node scripts/i18n-denetim.mjs` ve `--genis`: Toplam sarılmamış 0; altı dilde 18.070 anahtardan 0 eksik, 0 yer tutucu uyumsuz, 0 çelişki.
- `npx tsc --noEmit -p tsconfig.json` (web): 0 hata (birleştirme sonrası).
- `npx vitest run src/i18n src/lib src/components src/api`: 37 dosya, 306 test geçti.
- Dokunulan sayfaların testleri (67 dosya: auth, finance, accounting, stock, settings, loyalty, support, staffPayments, pos alt sayfaları, bonus, kapanisEgitim, onboarding, countsDepth, posAgentFaults, kabuk2 …): 603 test geçti.
- `origin/kardo/ustunluk` birleştirildi; tek çakışma `posAgent.tsx` (ortak dalda `Kabul|durum` bağlamı + bizim `numberFormat`), ikisi birlikte tutuldu.
