# Ürün ailesinin tasarım dili · Neon mint

İşletme Kontrol çalışma adıdır. Ortak işaret, ad kesinleşene kadar kullanılan taslaktır. Kullanıcı tercih ettiği marka rengini neon mint olarak belirledi.

## Karar ilkeleri

- **Kasa** siparişe ve adisyon toplamına yer açar. Kategori seçimini çizgiyle, seçilen ürün miktarını rakamla gösterir. Nakit ve kartı metin ve simgeyle ayırır.
- **İşletme paneli** seçili işletmeyi ve şubeyi görünür tutar. Ciro ve sapmaların hangi döneme ait olduğunu gösterir.
- **Firma paneli** müşteriyi ve operatörün yetkisini görünür tutar. Şirket işlemleri ve müşteri işlemlerinin kapsamını karıştırmaz.
- **Tanıtım sitesi** ilk ekranda gerçek kullanım biçimini örnek verilerle anlatır. Örnek adisyon tarayıcı belleğinde kalır. Sipariş, tahsilat veya kayıt oluşturmaz.
- **Hata ve sonuçlar** renk dışında açıklama ve mümkünse düzeltme adımı taşır. Başarılı işlem ile seçili öğenin görünümü farklıdır.

## Renkler

Neon mint `#00F5B8` üzerinde `#062A20` mürekkep kullanılır. Açık zeminde metin ve eylemler için koyu mint tercih edilir. Yüksek kontrast, işletmenin seçtiği ürün renkleri ve sadakat kartı temaları korunur.

| Değişken | Açık | Koyu | Kullanım |
|---|---|---|---|
| bg | #F3F6F5 | #111314 | Sayfa zemini |
| surface | #FFFFFF | #1B2022 | Kart, tablo ve menü |
| surface2 | #F6F9F8 | #252C30 | İkincil yüzey |
| line | #DFE6E3 | #333B3D | Ayırıcı |
| controlLine | #778782 | #788886 | Etkileşimli alan kenarı |
| ink | #12231F | #F8FAFA | Ana metin |
| ink2 | #425A54 | #C2C9C9 | Açıklama |
| ink3 | #536B65 | #A2ABAB | Etiket |
| button | #006E51 | #00F5B8 | Birincil eylem |
| buttonText | #FFFFFF | #062A20 | Birincil eylemin yazısı |
| accent | #006E51 | #52E2B7 | Bağlantı ve odak |
| good | #196B35 | #86DB8C | Başarılı sonuç |
| warn | #8A5300 | #E9B04A | Dikkat |
| crit | #B42318 | #FF928B | Hata ve kritik işlem |

## Yazı
- Gövde: **Inter**; başlık ve büyük rakamlar: **Inter Tight** (600, harf aralığı -0.015/-0.035em).
- Ölçek: ana rakam 48–52 · sayfa başlığı 24 · kart rakamı 22–26 · bölüm başlığı 15–16 (600) · gövde 14 · tablo 13 · etiket 12 (500, ink3).
- Tablolarda ve hizalanan sütunlarda `font-variant-numeric: tabular-nums`; tek büyük rakamda değil.
- Türkçe biçim: ₺186.420 · %23,3 · +%8,4 · 12 Aralık · 21:40. Eksende "₺10 bin".

## Bileşenler (MUI eşlemesi)
- **Düğmeler** için birincil eylem dolu, ikincil eylem çerçeveli ve geri dönüş sade metin olarak sunulur. Standart yükseklik 36 px, dokunmatik hedef en az 44 px, mobil uygulama hedefi en az 48 birimdir.
- **Segment (Bugün/Hafta/Ay):** surface2 kap, seçili öğe surface + line halka. MUI ToggleButtonGroup override.
- **Form alanı** kalıcı bir etiket, belirgin kenar ve klavyeyle izlenebilen odak halkası taşır.
- **Rozet (StatusBadge):** 22–24px hap; Önde (dolu daire, good), Yolunda (boş daire, nötr), Geride (üçgen, warn), Kritik (kare, crit), Paket dışı (kesik kenar + kilit). MUI Chip yerine kendi bileşenimiz.
- **Kart:** surface, 1px line, radius 12–14, gölge yok, padding 16–24.
- **İstatistik kutusu (StatTile):** etiket (12/500 ink3) · rakam (Inter Tight 22–26) · fark (+%5,1 good / -% crit) + "neye göre" ink3.
- **İlerleme (Meter):** 6–10px, iz accentSoft, dolgu series1; "bu saatte beklenen" = ink renkli 2px dikey işaret.
- **Tablo:** başlık surface2, 12/500 ink3; satır 13px, sadece alt çizgi; seçili satır accentSoft + soldan 2px series1; toplamlar tfoot'ta, üstte line2. Mobilde yatay kaydırma kutusu.
- **Sekmeler:** alt çizgili, aktif = ink + 2px alt çizgi.
- **Sol menü** aktif bölümü ikon ve yazı ile belirtir. Dar ekranda çekmeceye dönüşür.
- **Uyarı akışı (Dikkat isteyenler):** satır = durum ikon+etiket+şube / tek cümle / eylem bağlantısı.

## Grafik kuralları
- Çizgi 2px, sütun ≤24px ve tepesi 4px yuvarlak, nokta ≥8px + 2px surface halkası, alan dolgusu %10.
- Izgara 1px line, kesiksiz. Referans çizgi (hedef, gereken günlük puan) 1.5px kesikli ink3 + adı ve rakamı.
- ≥2 seri → lejant. Her noktaya rakam yazma; sadece uç/zirve. Hover'da tooltip; erişilebilir aria-label.
- Güncel seriyi mint, karşılaştırmayı gri ve açıklayıcı etiketlerle ayırın. Her grafikte tek değer ekseni kullanın.

## Metin dili
- Sade Türkçe, cümle düzeninde büyük harf ("Prim ve hedefler", "Dikkat isteyenler").
- Düğme fiille başlar: "Vardiyayı yayınla", "Sayımı aç", "Açık vardiyaya çıkar".
- Uyarı neyi, nerede, ne kadar söyler: "Kör sayımda ₺340 açık. Kasayı Seda Çelik kapattı."

## Kodda nerede
- Tokenlar (tek kaynak): `apps/web/src/design/tokens.ts`. Ekran dosyalarında `#rrggbb` ve degrade yasak; `src/design/design.test.tsx` yakalar.
- MUI teması: `apps/web/src/theme.ts` → `makeTheme('light' | 'dark')`. Tokenlara bileşenden `useDs()` ya da sx içinde `(t) => dsOf(t).series1` ile ulaşılır (`src/design/ds.ts`).
- Görünüm seçimi (Açık / Koyu / Cihaz ayarı): `src/lib/colorMode.tsx`, tarayıcıda `gorunum` anahtarıyla saklanır. Panelde kullanıcı menüsünde, personel ekranında Verilerim sayfasında. Kiosk her zaman açık temadadır (`FixedColorMode`).
- Ortak parçalar: `src/components/ui` → `StatusBadge`, `StatTile`, `Meter`, `SectionCard`. Biçimler: `fmtMoneyWhole` (₺186.420), `fmtPct` (%23,3), `fmtSignedPct` (+%8,4) `src/lib/format.ts`.
- Yazı tipleri: `@fontsource-variable/inter` ve `@fontsource-variable/inter-tight` (OFL), `main.tsx` içinde yüklenir; sunucuya bağımlılık yok.
- Mobil (Expo): `apps/mobile/src/ui/theme.ts` açık tema değerlerini kullanır.

## Tasarım incelemesi ve doğrulama

[Mahalle POS](https://mahalle.app/) ürünü ilk ekranda tanıtıyor. [Simpra](https://simprasuite.com.tr/) satış ve donanım çözümlerini, [Kardo POS](https://kardopos.com/) işletme türlerini ve modülleri öne çıkarıyor. İnceleme herkese açık içerikler ve kullanıcının paylaştığı POS görselleriyle sınırlı. İşaret, örnek kasa ve arayüz bileşenleri bu ürün için oluşturuldu.

Ortak bileşenler değiştiğinde `npm run test:units -- product` ile tasarım, katalog, tanıtım ve not girişini kontrol edin. Açık ve koyu temada 320, 390, 768, 1024 ve 1366 piksel genişlikleri inceleyin. Masaüstü simgesi için `apps/web/scripts/make-icons.mjs`, web için `BrandMark.tsx` ve mobil için `apps/mobile/src/ui/BrandMark.tsx` aynı işareti kullanır.
