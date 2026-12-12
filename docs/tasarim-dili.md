# Tasarım dili: "Sakin operasyon" (v1, 12 Aralık 2026)

Onur onayladı ("Beğendim, devam", 12 Ara 20:55). Görsel örnek: https://claude.ai/artifact/Eu5J38AjgDSifLTdRtg6sS
(artboardlar: Tasarım dili, Gösterge paneli, Prim ve hedefler). Bundan sonraki her ekran buna göre yapılır.

## İlkeler
1. **Rakam önde.** Her ekran tek bir ana rakamla açılır (gösterge: günlük ciro; prim: kazanılan). Süs yok.
2. **Renk bir anlamdır.** Mavi = veri/grafik. Yeşil = yolunda/önde. Amber = dikkat. Kırmızı = kritik (para/güvenlik). Başka vurgu rengi yok. Durum rengi her zaman ikon + yazıyla gelir, tek başına renk anlam taşımaz.
3. **Her uyarının bir işi var.** Uyarı: ne oldu + hangi şube + tek dokunuşla ne yapılır (bağlantı).
4. **Kardo düzeni tanıdık kalır:** sol modül menüsü, grup başlıkları (Genel, Personel, Satış, …). Paket dışı modüller menüde kilitli + "Ekle" ile görünür (gizlenmez): modüler satışın vitrini.
5. **Yasak:** degrade arka plan, emoji ikon, sol kenarı renkli kart, gölge yığını, lorem/uydurma metin, büyük harf + geniş harf aralıklı etiketler.

## Renk tokenları
| Token | Açık | Koyu | Kullanım |
|---|---|---|---|
| bg | #F6F5F2 | #0E0E0D | sayfa zemini (sıcak taş gri) |
| surface | #FFFFFF | #171716 | kart, tablo, menü aktif öğe |
| surface2 | #FAF9F7 | #1D1D1B | tablo başlığı, bilgi şeridi, segment arka planı |
| line | #E7E5E0 | #2A2927 | kart kenarı, tablo çizgisi |
| line2 | #D3D0C9 | #3A3936 | input/ikincil düğme kenarı, tfoot üst çizgisi |
| ink | #1A1917 | #EDECE8 | ana metin, BİRİNCİL DÜĞME zemini |
| ink2 | #5C5A55 | #A6A39C | ikincil metin |
| ink3 | #6E6B65 | #8D8A84 | etiket, eksen, açıklama (4.5:1 geçer) |
| accent | #1F5FBF | #6AA5F5 | bağlantı metni, odak halkası |
| accentSoft | #EAF1FC | #16253D | ilerleme çubuğu izi, seçili tablo satırı |
| series1 | #257DE0 | #338CED | grafikte "bugün / bu dönem" |
| series0 | #9A968E | #6B6964 | grafikte karşılaştırma (geçen hafta) |
| good / goodSoft | #0F7A2E / #E6F3E9 | #5BC77A / #14281A | Önde, yolunda, olumlu fark |
| warn / warnSoft | #8A5300 / #FBF1DA | #E9B04A / #2E240F | Dikkat, geride, maliyet sınır üstü |
| crit / critSoft | #B42318 / #FCEBE9 | #F27A72 / #331816 | Kritik: kasa açığı, Z tutmuyor |

Koyu tema otomatik ters çevirme DEĞİL; yukarıdaki koyu değerler ayrı seçildi. Kullanıcı seçimi + sistem tercihi.

## Yazı
- Gövde: **Inter**; başlık ve büyük rakamlar: **Inter Tight** (600, harf aralığı -0.015/-0.035em).
- Ölçek: ana rakam 48–52 · sayfa başlığı 24 · kart rakamı 22–26 · bölüm başlığı 15–16 (600) · gövde 14 · tablo 13 · etiket 12 (500, ink3).
- Tablolarda ve hizalanan sütunlarda `font-variant-numeric: tabular-nums`; tek büyük rakamda değil.
- Türkçe biçim: ₺186.420 · %23,3 · +%8,4 · 12 Aralık · 21:40. Eksende "₺10 bin".

## Bileşenler (MUI eşlemesi)
- **Düğme:** birincil = ink zemin, beyaz yazı, 36px, radius 8, gölgesiz. İkincil = surface + line2 kenar. Sade = metin. Tehlikeli = ikincil kalıp + crit yazı. Ekranda en fazla bir birincil.
- **Segment (Bugün/Hafta/Ay):** surface2 kap, seçili öğe surface + line halka. MUI ToggleButtonGroup override.
- **Input:** 36px, radius 8, line2 kenar; etiket üstte 12/500 ink3.
- **Rozet (StatusBadge):** 22–24px hap; Önde (dolu daire, good), Yolunda (boş daire, nötr), Geride (üçgen, warn), Kritik (kare, crit), Paket dışı (kesik kenar + kilit). MUI Chip yerine kendi bileşenimiz.
- **Kart:** surface, 1px line, radius 12–14, gölge yok, padding 16–24.
- **İstatistik kutusu (StatTile):** etiket (12/500 ink3) · rakam (Inter Tight 22–26) · fark (+%5,1 good / -% crit) + "neye göre" ink3.
- **İlerleme (Meter):** 6–10px, iz accentSoft, dolgu series1; "bu saatte beklenen" = ink renkli 2px dikey işaret.
- **Tablo:** başlık surface2, 12/500 ink3; satır 13px, sadece alt çizgi; seçili satır accentSoft + soldan 2px series1; toplamlar tfoot'ta, üstte line2. Mobilde yatay kaydırma kutusu.
- **Sekmeler:** alt çizgili, aktif = ink + 2px alt çizgi.
- **Menü (sol):** 236px, zemin bg, grup başlığı 11/500 ink3; aktif öğe surface + line halka; ikonlar 16px ince çizgi (1.5). Mobilde (<860px) çekmece.
- **Uyarı akışı (Dikkat isteyenler):** satır = durum ikon+etiket+şube / tek cümle / eylem bağlantısı.

## Grafik kuralları
- Çizgi 2px, sütun ≤24px ve tepesi 4px yuvarlak, nokta ≥8px + 2px surface halkası, alan dolgusu %10.
- Izgara 1px line, kesiksiz. Referans çizgi (hedef, gereken günlük puan) 1.5px kesikli ink3 + adı ve rakamı.
- ≥2 seri → lejant. Her noktaya rakam yazma; sadece uç/zirve. Hover'da tooltip; erişilebilir aria-label.
- Çift eksen yok. Kategorik renk gerekirse dataviz sırası (mavi, turuncu, aqua…) — ama önce gri+mavi yeter mi bak.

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
