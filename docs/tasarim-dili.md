# Tasarım dili

Panel, kasa, telefon, e-posta ve PDF aynı renkleri ve işareti kullanır. Yazı tipi Onest'tir; e-posta alıcının Arial yazısıyla, PDF gömülü Inter ile çizilir. Tasarım sade, minimal ve şıktır; hız görünüş kadar önemlidir: bir değişiklik tıklama eklemez, dokunma alanını küçültmez.

## 1. Renk

Dört renk vardır: **taş** zemin, **beyaz** kutu, **mürekkep** yazı ve gezinme alanı, **safran** tek vurgu. Değerlerin tek kaynağı `apps/web/src/design/tokens.ts`.

| Değişken | Açık | Koyu | Nerede |
|---|---|---|---|
| bg, surface2 | `#EFEEEA` | `#111A1D`, `#162124` | Sayfa zemini, geri planda kalan yüzey |
| surface | `#FFFFFF` | `#1D2A2E` | Üzerinde iş yapılan kutu, menü, pencere |
| accentSoft | `#E6E5DF` | `#2D3D43` | Basılı, üzerine gelinmiş, nötr etiket |
| line, line2 | `#DCDBD5`, `#C6C5BD` | `#314147`, `#42575F` | Ayırıcı; ikincil düğme kenarı |
| controlLine | `#737F83` | `#85959B` | Yazı alanı, onay kutusu ve anahtar kenarı (en az 3:1) |
| ink, accent, good | `#16262C` | `#F1F3F3` | Yazı, simge, seçili dolgu, olumlu sonuç |
| ink2, ink3 | `#596468` | `#A5B2B6` | İkincil yazı |
| button | `#FFC233` | `#FFC233` | Ana düğme; basılı `#EDA90C`; yazısı her zaman `#16262C` |
| warnSoft | `#FFF0C9` | `#4A3B14` | Dikkat isteyen satır ve etiket |
| crit, critSoft | `#A3271B`, `#F7E4DF` | `#FFA597`, `#4A2420` | Yalnız panelde: silme ve hata |
| `navTokens` | `#16262C` | `#0A1113` | Sol menü, PIN ve giriş ekranının koyu alanı, kasa kategorileri |

Kurallar:

- **Safran yalnız** ana düğmede, koyu alandaki seçili öğede ve dikkat isteyen yerde bulunur. Bir ekranda bir ana düğme. Açık zeminde safran yazı ya da ince çizgi yoktur (karşıtlık 1,6).
- Renk süs değildir, yalnız durumu söyler; aynı durum yazıyla da yazar.
- Yazı karşıtlığı en az 4,5; kenar ve grafik çizgisi en az 3. `design.test.tsx` bütün görünümlerde ölçer.
- Açık zeminde seçili öğe mürekkep dolgu ve beyaz yazıdır; koyu görünümde beyaz dolgu ve mürekkep yazı. Bu, açık anahtar ve seçim için kullanılan düğme için de geçerlidir: seçim düğmesine `aria-pressed` ya da `aria-current` verilir, tema onu safrandan ayırır.
- Bildirim ve onay sayısı bekleyen iştir: safran zemin, mürekkep rakam.
- Safran zeminde duran her yazı, koyu görünümde de `#16262C` olur; `ds.ink` orada kullanılmaz.
- Başarı için ayrı renk yoktur; sonuç yazıyla ve işaretle söylenir.
- Dikkat açık safran zemin ve mürekkep yazıdır.

### Hata ve silme

Kasada hata renksizdir: açık safran satırda ne olduğu ve ne yapılacağı yazar (`registerTokens`). Panelde ise **tek bir kiremit kırmızısı** kaldı. Gerekçe: panelde geri alınamayan işler (silme, iptal) ve form hataları var; yazıyı okumadan önce ayırt edilmeleri gerekir. Safran bunu yapamaz, çünkü ana düğmenin rengidir ve açık zeminde yazı olarak okunmaz. Mürekkep de öteki düğmelerden ayrılmaz. Kırmızı yalnız silme düğmesinde, hata yazısında ve eksi sapmada kullanılır; yanında her zaman yazı ya da işaret durur.

### Renk nerede işletmenindir

Ürün ve kategori rengi, numaratör görünümü, müşteri ekranı zemini, sadakat kartı ve QR menü teması işletmenin seçimidir; bu kurallar onlara uygulanmaz. İşletmenin yüklediği logo ve PIN görseli de aynen gösterilir.

## 2. Yazı

- Tek aile **Onest** (Latin, Türkçe, Kiril). Arapçada **Noto Sans Arabic**. İkisi de `apps/web/src/design/font/` içindedir, lisansları yanındadır (SIL OFL 1.1); dışarıdan yazı çekilmez. Tarayıcı yalnız gereken parçayı indirir.
- Ölçü: sayfa başlığı 24 (650) · bölüm başlığı 17-20 (650) · gövde 15 · ikincil 14 · en küçük 13.
- Cümle düzeni: büyük harfe çevirme, harf aralığı açma, eğik yazı ve slogan yok.
- Alt alta gelen tutarlarda ve tabloda rakamlar eş genişliktedir (`tabular-nums`). Tek başına duran büyük rakamda kullanılmaz; Onest bu ayarda 1 rakamının yanında boşluk bırakır.
- Türkçe biçim: ₺186.420 · %23,3 · +%8,4 · 12 Aralık · 21:40.

## 3. İşaret

Çatı ve altında fiş. Çatı bulunduğu yerin yazı rengini alır, fiş safrandır. Kaynak `design/BrandMark.tsx`; telefonda `apps/mobile/src/ui/BrandMark.tsx`.

- 48 pikselden küçükte dişleri seyrek küçük çizim kullanılır (bileşen kendisi seçer).
- Ürün adının yanında kutusuz durur. Koyu kutulu hali yalnız uygulama ve sekme simgesidir.
- Safran zemine ve fotoğrafın üstüne konmaz, eğilmez, renklendirilmez.
- Uygulama simgelerini `npm run icons -w apps/web` üretir.

## 4. Parçalar

| Parça | Kural |
|---|---|
| Kutu | Beyaz, köşe 12. Taş zeminde kenar çizgisi yok, tek gölge `0 1px 2px`. Kutu içindeki kutu ince çizgilidir. Koyu görünümde gölge yok. |
| Ana düğme | Safran, mürekkep yazı, köşe 10. Yükseklik 40, büyük 48, küçük 32; dokunmatik ekranda en az 44. |
| İkincil düğme | Beyaz, ince kenar. Üçüncül düğme yalnız yazıdır. |
| Pasif düğme | Düz zemin, ikincil yazı; soluklaştırma yok. |
| Form alanı | Köşe 10, `controlLine` kenar, kalıcı etiket. Odakta 2 piksel çerçeve. |
| Süzgeç | Bilgisayarda tek satırda yan yana, kutular kendi genişliğinde; telefonda alt alta. `FilterBar` ve `Filters` kullanılır; elle yazılan satıra `filterRowSx` verilir. |
| Durum (`StatusBadge`) | Küçük işaret ve yazı. Zemin, kenar ve hap yok. Anlam işaretin biçiminde ve yazıdadır. |
| Etiket (Chip) | Köşe 6, nötr zemin. Dikkat açık safran, hata açık kırmızı. |
| Sayı kutusu (`StatTile`) | Etiket 14, rakam 20 (650), altında fark ve neye göre olduğu. |
| Sol menü | Koyu alan. Simge yalnız ana satırda. Bulunulan sayfa safran. Alt başlıklar normal yazıyla. |
| Tablo | Satırlar ince çizgiyle ayrılır; başlık 13, gövde 14; toplam satırı kalın. |
| Sekme | Alt çizgili, seçili mürekkep. |
| Pencere | Köşe 14, tek ana düğme. |
| Grafik | Bu dönem `series1`, karşılaştırma gri. Paylarda `shareScale`; adı ve rakamı yanında yazar. |

### Kasa

Kasanın varsayılan görünümü açıktır. Koyuyu seçen kişinin seçimi o cihazda kalır; mutfak ekranının kendi ayarı vardır.

**Masa kutusu** üç dolgudan birini alır (`tableFills`):

| Dolgu | Durum |
|---|---|
| Beyaz | Boş, temizlenecek |
| Koyu | Dolu, sipariş bekliyor, ödeme alınıyor, hesabı basılmış |
| Safran | Hesap istedi |

- Kutuda masa adı, kişi ve garson, tutar ve süre yazar. Kalın kenar, renkli şerit, sandalye, kareli zemin ve uyarı simgesi yoktur.
- Sorun yazıyla söylenir: "72 dk sipariş yok", "Ali düzenliyor", "Onay bekliyor". Panelde seçilen süre rengi kutuyu boyamaz; süre aşılınca yazı çıkar.
- Masalar sırayla dizilir. "Görünüm" bölümünden "Salon planı" seçilebilir; plan da aynı kutularla çizilir, cihaz seçimi hatırlar.

**Adisyon** fiş gibi okunur: adet, ürün, tutar. Seçenek ve not ürünün altında küçük yazar; ürün resmi yoktur.

- Artı, eksi, not, çıkar ve öbür kalem düğmeleri yalnız dokunulan satırda açılır; en az 48 pikseldir. Yeni eklenen kalemin satırı kendiliğinden açıktır.
- Safran düğme yalnız ödeme düğmesidir. Önce göndermek gerekiyorsa "Gönder" mürekkep dolgulu olur.

## 5. Olmayacaklar

Renk geçişi, parlama, bulanık cam, neon, parıltı simgesi, emoji, her yerde hap, kutunun kenarında renkli çizgi ya da kalın renkli kenar, renkli kutucuk içinde simge, büyük harfli aralıklı başlık, eğik vurgu, süs hareketi. Hareket yalnız basılma tepkisidir (0,1 sn).

`src/design/design.test.tsx` renk karşıtlığını, `.ts`, `.tsx` ve `.css` dosyalarındaki sabit rengi, geçişi, eski neon renkleri ve bu listenin ölçülebilen maddelerini denetler. Vardiya çizelgesinin saat çizgileri işlevsel desendir ve ayrı tutulur. Kalın renkli kenarı bugün taşıyan dosyalar testte adıyla yazılıdır; o liste yalnız kısalır. Tanıtım sitesi (`pages/site`) kendi işinde yenilenir.

## 6. Kodda nerede

- `design/tokens.ts` renk ve yazı, `theme.ts` MUI parçaları, `design/ds.ts` bileşenden erişim (`useDs()`, `dsOf(t)`).
- `makeTheme(mode)` panel ve telefon, `makeTheme(mode, registerTokens(mode))` kasa, `makeNavTheme(mode)` koyu menü.
- Ortak parçalar `components/ui`; biçimler `lib/format.ts`; görünüm seçimi `lib/colorMode.tsx`.
- Dokunma ölçüsü `design/touch.ts`.
- E-posta `apps/api/src/mail/templates.ts`, PDF `apps/api/src/pdf/pdf.ts` aynı değerleri elle taşır: birini değiştirince ötekine de bakın. Windows uygulamaları (`apps/windows-*`), `deploy/private-rc6/login.html` ve `deploy/roofpos/status/index.html` de öyledir.

## 7. Bir ekranı bitirmeden önce

1. 1440 ve 390 genişlikte, açık ve koyu görünümde, Türkçe ve Arapça açıp bakın.
2. Yana taşma, kesik yazı ve 44 pikselin altında dokunma alanı arayın.
3. Aynı işin tıklama sayısını öncekiyle karşılaştırın.
4. Renkleri kapatınca durum hâlâ anlaşılıyor mu, bakın.
