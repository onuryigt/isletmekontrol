# RoofPOS tasarımını uygulama

Güncel ürün kuralları [DESIGN.md](../DESIGN.md) dosyasındadır. Yeni görünüm, eski safran ana düğme ve sürekli koyu menü tarifinin yerine geçer.

## Ortak kaynaklar

- Web, panel, kasa, kiosk ve personel ekranlarında [tokens.ts](../apps/web/src/design/tokens.ts) ve [theme.ts](../apps/web/src/theme.ts) kullanılır. Bileşen içinde `useDs()` veya `dsOf(theme)` ile etkin görünümü okuyun. Yazı ve zemin çiftlerini birlikte seçin. Özellikle `ds.button` ile `ds.buttonText` birlikte değişmelidir.
- [Ortak bileşenler](../apps/web/src/components/ui) form, tablo, gösterge ve filtreleri sağlar. Biçimlendirme için `lib/format.ts`, dokunma ölçüsü için `design/touch.ts`, görünüm seçimi için `lib/colorMode.tsx` kullanılır.
- Kasa, `registerTokens(mode)` üzerinden metinli hata ve uyarı sunar. Boş, dolu ve hesap isteyen masalar için `tableFills` kullanın. Renkle beraber durum açıklamasını ve klavye odağını koruyun. Erişimi sınırlı adisyon tutarını hiçbir görünümde açığa çıkarmayın.
- Web yazıları ve lisansları [design/font](../apps/web/src/design/font) altında yer alır. Inter Latin ve Latin Extended dosyaları `@fontsource-variable/inter` 6.0.1 paketindendir. Windows web kabuğunda yazılar çevrimdışı açılmalıdır.
- [Mobil tema](../apps/mobile/src/ui/theme.ts) ve [tanıtım sitesi](../apps/site/dosya/stil.css) ayrı derlenir. Temel renkler değiştiğinde ikisini de kontrol edin. Uygulama simgeleri için `npm run icons -w apps/web` kullanılır. E-posta ve basılı PDF ayrı ortamlardır, ekran temasını bu çıktılara zorlamayın.

[27 Aralık 2026 ekran kontrolü](ekran-kontrolu.md) web ve mobilde denenen sayfaları listeler.

## Bir ekranı bitirmeden önce

1. 390, 768, 1366 ve 1440 px genişlikte açık ve koyu görünümü, Türkçe ve sağdan sola metni deneyin. Uzun ürün adı, boş liste, bağlantı hatası ve yüklenme halini kontrol edin.
2. Dokunma hedeflerini, odak sırasını ve ödeme kısayollarını sınayın. Normal yazı için en az 4,5 ve etkileşimli sınır için en az 3 karşıtlık oranı sağlayın. Kullanıcı yazıyı büyüttüğünde toplam ve eylem düğmesi kaybolmamalı.
3. Renkler kapalıyken durum anlaşılmalı. Eski akışa göre işlem sayısını, izinleri, tekrar gönderim korumasını ve hata sonrası geri dönüşü kontrol edin.
4. Etkilenen uygulamaların testlerini çalıştırın. Görsel kontrolü yapılmayan ekranları değişiklik açıklamasında belirtin.

```sh
npm run typecheck -w apps/web
npm test -w apps/web -- src/design/design.test.tsx src/pages/pos/FloorScreen
(cd apps/mobile && npm run typecheck && npm test -- --runInBand)
node --test apps/site/test/site.test.cjs
```
