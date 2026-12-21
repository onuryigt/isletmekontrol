# b-son raporu: parçalar arası dil tekleştirme ve son temizlik

Dal: `kardo/b-son` (taban `origin/kardo/ustunluk` aeaa4b11, teslimden önce yeniden birleştirildi).
Yalnız dil; davranış değişmedi, Türkçe görünen metin değişmedi, test dosyasına dokunulmadı, `pages/legal/texts.ts` ve satış ekranı (`pages/pos/`) dışarıda kaldı.

## 1. Tek terim sözlüğü — yapıldı

Üç ekibin (b-panel, b-pos, b-finstok) terim tabloları `06-dil-ikinci-asama.md` sözlüğüne tek tablo olarak eklendi (kredi satırından sonraki satırlar). Ayrışan noktalarda seçim ve gerekçe:

| Terim | Seçim | Gerekçe | Uygulanan değer |
|---|---|---|---|
| Market (modül pazarı) | en/de/fr/es Marketplace, ru Маркетплейс, ar سوق التطبيقات | de'de 15 değerin 14'ü zaten Marketplace; diğer diller de öyle | de kabuk Marktplatz, fr/es/ru/ar genel "Market/Маркет/السوق", panel2 "Marketi aç" (boutique/tienda/المتجر) düzeltildi. Getir'in "Market siparişi" (bakkal) cümlesi bilerek dokunulmadı |
| satış ekranı | Verkaufsbildschirm / écran de vente / pantalla de venta / экран продаж / شاشة البيع | çoğunluk kullanımı (es'te ~166 değer) ve kabuk dili | kabuktaki son 5 anahtar (kurulum, PIN, onay istekleri, aç, yeni sekmede aç) Kasse/caisse/касса/نقطة البيع'dan çevrildi; es "pantalla de ventas" → "pantalla de venta" (25 değer) |
| para puan | en Cash points, es Puntos monetarios | sözlük satırıyla bir; lib ve diğer parçalar eşitlendi | |
| kazanım (sadakat) | de Gutschrift, es Acumulación | Punkte-Gutschrift doğal; es "ganancia" kâr anlamına kayıyor | de panel2 cümlesi ve tur "Sammelliste" → "Gutschriftliste" dahil |
| gel-al | ru На вынос, ar سفري | yerleşik restoran terimi | ar lib "سفري (Take Away)", "الصندوق (سفري)" vb.; de pos2 "Abholung" → "zum Mitnehmen" |
| izin (personel) | es Permiso de ausencia | çıplak "Permiso" yetki ile karışıyordu | panel1/2/3/pos2 |
| ve {n} ürün daha | ru "и ещё товаров: {n}" | sayıdan bağımsız kalıp | |
| maliyet (es) | coste | İspanya İspanyolcası kararı | Costo/Costos → Coste/Costes (6 değer) |
| karantina (de) | Sperre / gesperrt | b-pos "Sperrbestand" yazmıştı; tek sözcük ve sıfat biçimi her yerde uyuyor | lib "in Quarantäne" → "gesperrt" |
| iş emri (de) | Fertigungsauftrag | üretim bağlamı | tur "Arbeitsaufträge" düzeltildi |
| kiosk (fr) | borne | self servis terminal anlamı | 11 değer; mağaza türü sayımındaki ("cadde, AVM, kiosk") "kiosque" bilerek kaldı |
| kadro kuralı (fr) | règle d’effectif | tipografik kesme işareti | |
| muhtasar | b-finstok biçimi (adı + ayraç içinde açıklama) | Türkiye'ye özgü beyanname, ad korunmalı | |

Bu iş için 155 sözlük düzenlemesi yapıldı (commit 408e573c).

Bilerek ayrık bırakılanlar (anlamları farklı olduğu için): de talep = Antrag (İK talebi) / Anforderung (stok); es kalem = línea, partida ya da artículo (anlama göre); de birkaç kabuk/lib cümlesinde mesai = Überstunden (fazla mesai anlamı).

## 2. Yazım kuralları — yapıldı

Commit 2dd33617. Değişiklikler betikle bulundu, elle doğrulandı, sonra uygulandı.

- **fr:** 62 düzenleme.
  - 31 değerde `: ; ? ! »` öncesindeki boşluk U+00A0 yapıldı.
  - 1 değerde U+202F, U+00A0 yapıldı.
  - 44 değerde harf arasındaki ASCII kesme işareti ’ yapıldı.
- **ar:** değişiklik gerekmedi. Kalan ASCII `, ; ?` hep şu türden:
  - ondalık sayılar
  - CSV örnekleri
  - giriş biçimi örnekleri ("1, 15", "5, 10, 15", "Getir, Yemeksepeti")
  - e-posta ve model listeleri
  - "= ? TL" kalıbı
- **ru:** 21 değer sayıdan bağımsız kalıba çevrildi. Örnekler:
  - `{label}: не менее {n} симв.`
  - `Счета гостей, открытые дольше {dakika} мин: {n}`
  - `{personName}: пропущено смен — {absent}.`
  - `Товаров с отклонением выше порога {pct}%: {n}.`
- **ru, değiştirilmeyenler:** "{x} sözcük" kalıbı 405 değerde var. Kalanlar ad, fiil ya da kısaltmadan sonra geliyor (чел., мин, дн., шт.) ve doğru.

Yer tutucular, URL'ler, kod ve marka adları korundu. `i18n-denetim` yer tutucu uyumsuzluğu 0.

## 3. Bir-iki sözcüklü anahtarlar — yapıldı

Kaynakta bağlamsız 1–2 sözcüklü anahtar sayısı 6.881. Bunların 1.481'i birden çok dosyada ya da alanda, 1.398'i birden çok alanda kullanılıyor.

Bağlamlı biçimi olan 84 temel anahtarın 70'i çıplak da kullanılıyor. Bu 526 çağrı yerinin hepsi tek tek gözden geçirildi. Yanlış anlama düşen **44 çağrıya** var olan bağlamlı anahtar verildi (36 dosya, commit 17c2f3c0):

| Değişiklik | Yer sayısı | Not |
|---|---|---|
| `Geri al` → `Geri al\|arşiv` | 25 | arşivden geri yükleme düğmeleri; çıplak biçim "Undo" |
| `Görünüm` → `Görünüm\|liste` | 7 | çıplak biçim "Appearance" (tema) anlamında |
| `İptal` → `İptal\|eylem` | 3 | fr/es çıplak biçim isim: Annulation/Anulación |
| `Kalem` → `Kalem\|stok` | 3 | |
| `Kapanan` → `Kapanan\|durum` | 2 | çıplak en biçim "Settled" |
| `İşlem` → `İşlem\|olay` | 2 | |
| `Eksik` → `Eksik\|miktar` | 1 | |
| `Kabul` → `Kabul\|durum` | 1 | |

Ek düzeltmeler:
- **ru/ar borç-alacak ters çevrilmişti.** Borç ru «Кредит» / ar «دائن» idi; alacak ru «Дебет» / ar «مدين» idi. Doğrusu borç = дебет / مدين, alacak = кредит / دائن. 12 değer düzeltildi.
- ru "Son" (rapor tablosundaki son tarih) → «Последний».

Bilerek çıplak bırakılanlar (bağlam belirsiz ya da mevcut çeviri doğru):
- StaffLedger:573 ve SalesSourcesPage:692'deki `Geri al`
- HqMessages'taki `Konu` ("Topic" doğru)
- `lib/posTicketOps.ts` VOID gerekçesi "İptal"

## 4. Küçük artıklar

- **Yapıldı:** `franchise/BillsTab` `' (otomatik)'` eki. Etiket artık `t('{durum} (otomatik)', { durum })`; yeni anahtar genel parçaya 6 dilde eklendi (commit 1a991fdf).
- **Yapılmadı, yalnız rapor — "Havuz":** `lib/posFloor.ts:307` (`POOL: tx('Havuz')`), `pages/pos/FloorScreen.tsx` ve `pages/panel/pos/floorLayout.ts`. Satış ekranı bu turun kapsamı dışında olduğu için dokunulmadı. Anahtar 6 dilde zaten çevrili ("havuz" = yüzme havuzu, kroki süsü), yani görünen bir eksik yok.

## 5. Çeviri kalitesi örneklemi — yapıldı

Her dilden 150 anahtar seçildi. Seçim, dile göre ayrı tohumlu rastgele çekimle yapıldı. Uzun cümleler ağırlıklı: 8+ sözcük ×4, 4–7 sözcük ×2. Her örnekte 57–70 uzun cümle var. Anlam hatası arandı: yanlış anlam, olumsuzluk, özne/nesne, eksik ya da fazla bilgi, sözlük dışı terim, çevrilmemiş Türkçe, yer tutucu.

| Dil | İncelenen | Bulgu | Oran | 400'e çıkış |
|---|---|---|---|---|
| en | 150 | 1 | %0,7 | gerekmedi |
| de | 150 | 0 | %0 | gerekmedi |
| fr | 150 | 2 | %1,3 | gerekmedi |
| es | 150 | 1 | %0,7 | gerekmedi |
| ru | 150 | 2 | %1,3 | gerekmedi |
| ar | 150 | 2 | %1,3 | gerekmedi |

Bulguların hepsi düzeltildi (8 değer):
- **en:** işveren maliyetindeki "primler" çevirisi "bonuses" → "social security contributions" (burada SGK primi anlamında).
- **fr:** "créneaux prédéfinis" → "modèles de créneaux"; "entrées-sorties" → "pointages".
- **es:** "registros de turno" → "registros de jornada" (mesai).
- **ru:** "Açık" (ayar) için «Открыт» → «Включено»; "kesim saati" → «время отсечки».
- **ar:** sayım cümlesine eksik "الجرد" eklendi; giriş-çıkış "تسجيل دخول وخروج" (oturum açma anlamı) → "سجلات حضور وانصراف".

Sayılmayan ama not edilen küçük noktalar:
- de: "Son kullanma (isteğe bağlı)" "Ablaufdatum" kalmış; sözlükte "MHD".
- en: "Okuyan" → "Read"; "Read by" daha açık olurdu.
- fr: birkaç değerde « » yerine düz tırnak var.

## Anadil denetimi gereken liste

- ru: borç/alacak düzeltmesi (дебет/кредит) muhasebe ekranlarında gözle doğrulanmalı; ar: مدين/دائن aynı.
- ru «Включено: …» (uygulama ödemesi ayarı açıklaması) — ayar bağlamı ekranda doğrulanmalı.
- ar «باركود قصير يبدأ بـ S» ("S barkodu üret") — "kısa" eklemesi doğru mu.
- de karantina = Sperre/gesperrt seçimi ve Gutschrift (sadakat kazanımı).
- es "Permiso de ausencia" ve "Acumulación".
- fr "borne" (kiosk) ve "écran de vente".

## Bitiş kontrolleri

Birleştirmeden sonra (`git merge origin/kardo/ustunluk`):

- `node scripts/i18n-denetim.mjs`: sarılmamış 0. Altı dilde 18.064 anahtar; eksik, yer tutucu uyumsuzluğu ve parçalar arası çelişki 0.
- `node scripts/i18n-denetim.mjs --genis`: sarılmamış 0.
- `agir.sh npx vitest run src/i18n src/lib/tours`: 2 dosya, 31 test geçti.
- `agir.sh npx tsc --noEmit -p tsconfig.json`: 0 hata.
- `agir.sh npx vitest run` (tüm web): 378 dosyanın 375'i, 3.645 testin 3.642'si geçti.
  - Kalan 3 hatanın ikisi yük altında zaman aşımı: `PosScreen.test.tsx` ve `PosScreenD1c.test.tsx` tek başına koşunca geçiyor.
  - **Kalan tek gerçek hata ortak dalda zaten var:** `pages/panel/pos/PosPanelMenu.test.tsx:42`.
    - Test, menü İngilizceye geçince `navigation` adını "Point of sale" bekliyor.
    - `553751f9` ("Panel dili son tur…") en kabuk `'Satış ekranı'` değerini "Sales screen" yaptı, test güncellenmedi.
    - Bu dal değeri değiştirmedi. Sözlük kararı "sales screen" olduğu için değer geri alınmadı.
    - Test dosyası değiştirme yasağı nedeniyle düzeltme ortak dalda yapılmalı: beklenen ad "Sales screen" olmalı.
