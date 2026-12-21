# d-panel3: panel dili ikinci aşama raporu

Dal `kardo/d-panel3` (`origin/kardo/ustunluk` birleştirildi). Alan: `pages/panel/` kökünde adı (büyük/küçük harf duyarsız) `RolesPage.tsx` ve sonrası olan dosyalar: 42 kaynak dosya + bu turda eklenen `textParts.tsx` (43), 16 test dosyası. Sözlük parçası `panel3`.

## Sayılar

| Ölçüt | Başlangıç | Bitiş |
|---|---|---|
| `i18n-denetim --dosya <alan>` sarılmamış metin | 2175 | 0 |
| `i18n-parca durum panel3` eksik (dil başına) | — | en 0, de 0, fr 0, es 0, ru 0, ar 0 |
| `cevrilecek/panel3.json` | — | silindi (araç sildi) |
| Parçadaki çeviri sayısı (her dil) | 0 | 1613 |
| Web tip denetimi | — | 0 hata |
| `vitest run src/i18n` + alan testleri (16 dosya) | 158/158 (alan) | 17 dosya, 181/181 geçti |

Bilinçli `i18n-ignore`: `SalesSourcesPage.tsx` içinde iki satır (`i18n-ignore-next-line`): dosya biçimi adları (Excel (.xlsx), CSV) ve API örneğindeki alan adları (`POST`, `Authorization: Bearer`, `status: "CANCELLED"`, `type: "RETURN"`) çevrilmez. `SalesBudgets.tsx` içinde ay kısaltmaları tablo anahtarı olarak kalır (görünen ad `dateFormat({ month: 'short' })` ile etkin dilden gelir).

## Yapılanlar

- Dört partide 42 dosya sarıldı (rol, satış, satış kaynakları/hedef/bütçe, kurulum sihirbazı, vardiya ailesi, görev ailesi, ekip bugün, puantaj, eğitim, ücret, çalışma saatleri, yardımcı `*Insights.ts` dosyaları).
- Bölünmüş cümleler tek anahtara toplandı (ör. `'{n} kişi daha'`, `'{sure} onay bekliyor'`, `'Toplam ({n} kişi)'`, koşullu ekler için iki tam anahtar: `'{tarih} gününden geçerli olacak'` / `'{tarih} gününden geçerli'`). `{v}`, `{length}`, `{fmtMoney}` gibi anlamsız yer tutucular anlamlı adlarla değiştirildi.
- JSX parçası içeren cümleler için alanımda yeni yardımcı: `apps/web/src/pages/panel/textParts.tsx` (`withParts(çevrilmiş cümle, { ad: <Bağlantı/> })`).
- `tr-TR` sabitleri etkin dile bağlandı (`currentLocale()`, `numberFormat`, `dateFormat`, `fmtNumber`). `toLocaleLowerCase('tr-TR')` / `localeCompare('tr')` arama-sıralama doğruluğu için olduğu gibi kaldı.
- Denetimin yakalamadığı (Türkçe harf taşımayan) görünür metinler de elle tarandı ve sarıldı: tablo başlıkları ('Saat', 'Tutar', 'Garson', 'Toplam'…), 'Kapat', 'Kaydet', 'indirim yok', `${n} saat` vb. (yaklaşık 60 yer).
- Modül düzeyi sabitler `tx()` ile işaretlendi, gösterim yerinde `t()` ile çevrildi. d-lib'e ait `LEAVE_TYPE_LABEL`, `SHIFT_REQUEST_STATUS` ve d-panel2'ye ait `RANGE_PRESETS` yalnız gösterim yerinde `translate(...)` ile sarıldı; kaynak dosyalarına dokunulmadı.
- Çeviri: 3 yardımcı (en+de, fr+es, ru+ar), terim sözlüğüyle. Hepsi yer tutucu ve boşluk denetiminden geçti; `yaz` reddi olmadı.
- Birleşim sonrası `tur` parçasıyla 67 ortak anahtar çakıştı (aynı anahtar iki parçada farklı). Kendi parçamda `tur`'un çevirisini aldım (başka parçaya dokunmadan). Listesi aşağıda.

## Ortak dosyalar

Dokunulmadı: `src/i18n/index.tsx`, `scripts/i18n-*.mjs`, `kabuk.ts`, `lib/format.ts`. s-dil'den istek yok.

## Emin olmadığım çeviriler / bakılması gerekenler

1. **`tur` ile ortak anahtarlar, bizim bağlamda zayıf kalanlar** (tek anahtar tek çeviri olduğu için `tur`'un seçimi geçerli oldu; iki ekip birlikte karar vermeli):
   - `Kurulum` → en "Installation", de/fr/ru/ar "Installation/Установка/التثبيت". Bizde kurulum sihirbazı (Setup) anlamında; "Setup / Einrichtung / Configuration / Настройка / الإعداد" daha doğru.
   - `İptal` → en "Cancel", de "Abbrechen". Satış raporunda "iptal" sayısı (Void/Storno) anlamında; `İptal et` de ise "Stornieren" oldu (diyalog düğmesi için "Abbrechen" beklenirdi): de'de ikisi ters düşmüş olabilir.
   - `Puan` → "Points/Punkte/Баллы/النقاط". Görev değerlendirmesinde ve eğitim sınavında "score" anlamında.
   - `Son gün` → "Due date / Fristende / Date limite"; bazı yerlerde "son gün" yalnız aralığın bitiş günü.
   - `İşlem` → en "Transaction", de "Vorgang". Bizde tablo sütunu olarak "Action / Aktion" (işlem düğmeleri).
2. `Aralık` → December (ay). "Aralık" (range) anlamı da olabilir; ay listesindeki bağlamda ay seçildi.
3. Tek başına `İzin` → leave (Urlaub/congé…); `{acik} izin`, `İzin ara`, `İzin karşılaştırması`, `Aramaya uyan izin yok.` → rol yetkisi (permission). ` ve {n} izin daha` rol kartında yetki anlamında; yardımcılar "leave" diye çevirmişti; elle "permission" anlamına düzeltildi (en, de, fr, ru, ar; es zaten "permisos").
4. Puantaj gösterge kodları `İ`, `D`, `HT`, `RT` her dilde Türkçe kod olarak kaldı (hücrelerde aynı harf görünüyor). Kodlar yerelleşirse açıklama metni de değişmeli.
5. en/de'de sertifika/anahtar için "iptal" → "revoke / widerrufen" (sözlükteki void/cancel yerine, bağlamda doğal olduğu için).
6. ru: `Kanıt` → "Подтверждение" (onay ile karışabilir; "Доказательство" alternatif), `Vergi numarası` → "ИНН", cinsiyetli fiiller "(а)" biçiminde.
7. es: `Ciro` → "facturación" (sözlük); es/kabuk.ts `Ciro` için "Ventas" kullanıyor.
8. fr: `İstasyon` → "Poste de travail" (vardiya için yasak olan "poste" ile karışmasın diye bakılmalı); `Kısa sınav`/`Sınav` ikisi de "Quiz".

## Yapılmayanlar

- Madde 1'deki ortak anahtar anlam çakışmaları: başka ekibin parçasına dokunamadığım için çözülmedi; ayrı anahtar (ör. bağlamlı `'Kurulum (sihirbaz)'`) ya da ortak karar gerekiyor.
