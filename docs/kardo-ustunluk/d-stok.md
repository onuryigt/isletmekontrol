# d-stok — dil ikinci aşama raporu

Alan: `apps/web/src/pages/panel/stock/`, `purchasing/`, `production/` (45 kaynak dosya). Sözlük parçası: `stok`. Dal: `kardo/d-stok`.

## Sayılar

- Başlangıç: 2833 sarılmamış metin (`i18n-denetim --dosya`, 45 dosya).
- Bitiş: 0 sarılmamış metin. `stock/fixtures.ts` içindeki 26 satır test verisi olduğu için `// i18n-ignore: test verisi` ile işaretlendi.
- Parça: `stok` 1836 anahtar; `i18n-parca durum stok` → çevrilecek 0, her dilde eksik 0 (en, de, fr, es, ru, ar).
- `origin/kardo/ustunluk` birleştirildi (d-tur'un `tur` parçası geldi); alana yeni dosya ya da metin girmedi. `tur` ile aynı anahtarlarda farklı çeviriler (en 11, de 16, fr 18, es 16 ve ru/ar'da birkaç) `tur`'daki çeviriye eşitlendi; i18n çelişki testi yeşil.

## Testler

- Web `tsc --noEmit`: 0 hata.
- `vitest run src/i18n` + stok, satın alma, üretim: 15 dosya, 144 test geçti, 0 başarısız.

## Yapılanlar (davranış değişmedi)

- Bölünmüş cümleler adlı yer tutuculu tek anahtara toplandı (`{n}`, `{miktar}`, `{urun}`, `{kisi}`, `{zaman}` vb.); araç yer tutucuları (`{v}`, `{fmtX}`) anlamlı adlara çevrildi.
- Türkçe harfsiz görünür metinler de (`Kapat`, `Hat yok`, tablo başlıkları, ay kısaltmaları, durum etiketleri) elle sarıldı.
- Modül düzeyi sabitler `tx()` ile işaretlendi, çizildikleri yerde `t()` ile çevrildi (sekme etiketleri, `ResponsiveTable` başlıkları, ay adları, durum metinleri).
- `toLocaleString('tr-TR')` / `Intl.*('tr-TR')` kullanan biçimler `currentLocale()`'a bağlandı (LotsExtras, CostsPage, RecipesPage, SuppliersTab, ProductTimelineChart). `toLocaleLowerCase('tr-TR')` aramaları olduğu gibi bırakıldı.
- Cümle içi kalın parça için `stock/common.tsx`'e küçük yardımcı eklendi: `BOLD_MARK` + `withBold(cümle, değer)`.
- SettingsPage: `{what} ekle` gibi tür adı yapıştıran kalıplar her tür için ayrı tam cümleye bölündü.
- Tarif sürüm etiketi `{n}. sürüm` tek anahtar oldu (önceden sayı + `. sürüm` yapıştırılıyordu).

## Ortak dosyalar

- `kabuk.ts` ve başka ekiplerin parçalarına dokunulmadı.
- `lib/production.ts` (`STEP_ACTION_LABEL`) ve `lib/stock.ts` (`IMPORT_ACTION_LABEL`) d-lib'in dosyaları; değiştirilmedi, yalnız benim alanımdaki çizim yerinde `t(...)` ile sarıldı. Bu sabitlerin anahtarları d-lib parçasında çevrilmeli.

## Emin olunmayan çeviriler / terim önerileri

Sözlükte olmayan, ekip içinde tutarlı kullanılan terimler (sözlüğe eklenebilir):

| TR | en | de | fr | es | ru | ar |
|---|---|---|---|---|---|---|
| parti | batch | Charge | lot | lote | партия | دفعة |
| SKT | Exp. | MHD | DLC | Caduca | Годен до | تنتهي الصلاحية |
| iş emri | work order | Fertigungsauftrag | ordre de fabrication | orden de producción | производственное задание | أمر عمل |
| hat | line | Linie | ligne | línea | линия | خط |
| yarı mamul | semi-finished | Halbfertigprodukt | produit semi-fini | semielaborado | полуфабрикат | منتج نصف مصنّع |
| talep | request | Anforderung | demande | solicitud | заявка | طلب |
| sevk | dispatch | Versand | expédition | envío | отгрузка | شحن |
| karantina | quarantine | Sperre/gesperrt | quarantaine | cuarentena | карантин | الحجر |
| malzeme | ingredient | Zutat | ingrédient | ingrediente | ингредиент | مكوّن |

Gözden geçirilmesi önerilenler:

- `Tedarik eden` (talep akışında tedarik eden depo): en "Supplier", fr "Fournisseur" — tedarikçi firma ile karışabilir. de `Teslim deposu`/`Tedarik deposu` ikisi de "Lieferlager".
- `talep` Arapçada `طلب`, sipariş/adisyon ile aynı kelime; bazı yerlerde "طلب شراء/أمر شراء" ile ayrıldı.
- Almanca "Ürün talepleri" için kabuk.ts'teki karşılıkla (Anfrage?) "Anforderung" uyumu kontrol edilmeli.
- `Brüt kâr`: de "Rohgewinn", fr "Marge brute" (fr'de "Marj" ile benzer okunur).
- `Eksik çıkan` / `Fazla çıkan` (sayım sonucu), `Karşılama` (tedarikçi karnesi teslim oranı), `Kalem kapsaması {rateText}`, `Uyum puanı {score}`, `Kaydırma önerileri`, `Bana gelenler`, `Yaklaşan sayılır`: bağlam kısa, çeviriler makul ama kontrol edilmeli.
- `Aç` / `Açık`: ru/ar "aç (open)" olarak çevrildi; anahtar başka yerde aç/kapa düğmesi olarak kullanılıyorsa uymayabilir.
- `Son alışa göre {deger}%{miktar}`: `{deger}` işaret (+/boş), bazı dillerde `%` sona alındı.
- Ay kısaltmaları (Oca…Ara): ar'da kısaltma olmadığından tam ay adı; fr/de kısaltmalar eşit uzunlukta değil.
- `Stok koruması`, menü yolları (`Muhasebe › KDV raporları › Beyanname kilidi`, `Stok ▸ Reçeteler`): diğer ekiplerin menü çevirileriyle aynı olmalı.
- Arapça `{n} منتج` gibi sayılı kalıplar tekil isimle; arayüz için kabul edilebilir, dilbilgisi açısından ideal değil. Rusça sayılı kalıplar "Товаров: {n}" biçiminde çoğul sorunundan kaçınıyor.

- `tur` ile eşitlenen ama stok bağlamında zayıf kalan tek anahtarlar: `Hedef` (transferde varış yeri; fr/es "Objectif/Objetivo"), `Kart` (ürün kartı; fr/es "Carte/Tarjeta"), `İptal` (fr/es isim "Annulation/Anulación"), `Teslim` (de "Übergabe", fr "Remise"), `Puan` (en/fr "Points"), `İşlem` (en "Transaction"). Bağlama göre ayrı anahtar gerekebilir; s-dil'in kararı.

## Yapılmayanlar

- Yok (alan içinde). d-lib sabitlerinin çevirisi d-lib'e kalır.
