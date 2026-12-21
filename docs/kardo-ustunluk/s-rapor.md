# s-rapor (son tur) raporu

Dal: `kardo/s-rapor` (`origin/kardo/ustunluk` üstünde; `2215d55e` rol şablonu düzeltmesi birleştirildi).
Göç: `20270301145000_s_rapor_attach_royalty_settlements` (aralık 145000–145999).

## Kapanan maddeler (12/12, biri kısmen)

| # | Madde | Ne yapıldı |
|---|---|---|
| 1 | Abonelik e-postasında dosya eki | `MailMessage.attachments` (en çok 8 MB). Resend, Postmark, Brevo ve SMTP eki taşıyor. Abonelik özeti XLSX olarak da gidiyor (Özet, Şubeler, Ürünler, Kategoriler, Ödeme tipleri, Saatler sayfaları). Abonelikte "Özeti Excel (XLSX) eki olarak da gönder" anahtarı var (varsayılan açık), önizlemede ekin adı ve boyutu görünüyor. Sahte sağlayıcıyla sınandı. |
| 2 | Stok nabzında maliyet hareketin günündeki maliyetle | Satışlar güne göre toplanıyor. Her gün, o güne kadarki son `stock_cost_records` kaydıyla (öncesinde kayıt yoksa ilk kaydın önceki maliyetiyle) hesaplanıyor. Kayıt yoksa kartın bugünkü maliyeti kullanılıyor. |
| 3 | Royalty oranı tarihli | `branch_royalty_rates.valid_from` (varsayılan 2000-01-01, yani eski kayıtlar "bütün dönemler" anlamına geliyor). Şube başına tarih benzersiz. Rapor her günü o gün geçerli oranla çarpıyor. Yeni sütun "Dönemde oran değişimi" ekleniyor, oran değiştiyse ağırlıklı oran gösteriliyor, oranın tanımsız olduğu günler için not düşülüyor. Pencerede "Geçerlilik başlangıcı" alanı ve geçmiş satırı var. İşlem geçmişine tarih de yazılıyor. |
| 4 | Ortalama sepet ayarı anasayfa panosunda | `pano.service.ts`: işletme ayarı açıksa ortalama hesap cariye yazılanları ve tutarı sıfır olan fişleri dışlıyor (şube ve toplam). Ciro değişmiyor. |
| 5 | Faturalar kartı ile muhasebe kartının örtüşmesi | Ayrı "Faturalar" kartı kaldırıldı. Ödenecek/tahsil edilecek fatura özeti, "Son muhasebe kayıtları" kartının başına "Fatura durumu" şeridi olarak taşındı. |
| 6 | Kanal paylarında tahmin ile gerçekleşen hakediş | Yeni tablo `channel_settlements` (RLS + FORCE + `tenant_isolation`, tenant-filter kaydı). Raporda "Hakediş gir" penceresi var (SALES_MANAGE ve şube kapsamı denetleniyor, en çok 92 gün, kayıt ve silme işlem geçmişine yazılıyor). Kanal payları raporunun platform bölümüne "Gerçekleşen kesinti", "Gerçekleşen hakediş" ve "Fark (hakediş − tahmin)" sütunları eklendi. Satışı olmayan ama hakedişi olan platform da satır olarak görünüyor. |
| 7 | `design.test.tsx` | Kalan sabit renkler `design/tokens.ts`'e taşındı (`PAPER_COLORS`, `ASSISTANT_CHART_COLORS`, `columnStripes`). Test geçiyor. |
| 8 | Zayi satırına liste değeri; stok kapalıyken not | Zayi satırının değeri artık temel birim miktarı × kart liste fiyatıyla hesaplanıyor (liste fiyatı yoksa boş). Stok modülü kapalıyken kart gizlenmiyor, "Stok modülü kapalı" notu ve "Modülleri yönet" bağlantısı çıkıyor (bağlantı yalnız BUSINESS_UPDATE yetkisiyle görünüyor). |
| 9 | Pano kartları anlık tazelensin | Yeni uç `GET /overview/pano-stream` (SSE, PANO_VIEW). Satış ekranı olay yolundaki (`PosEventsService`) `ticket` ve `menu` olaylarını kişinin görebildiği şubelerden dinliyor. En çok 10 sn'de bir `changed` gönderiyor, 15 sn'de bir yoklama yapıyor ve 5 dakikada kapanıyor (istemci yeniden bağlanıyor). Panoda dönem canlıyken `connectLive` ile bağlanıyor ve `changed` gelince kartları tazeliyor. Eski 5 dakikalık yoklama yedek olarak kaldı. |
| 10 | Alıcı başına atlanma nedeni ve değiştirilemez teslim kaydı | "Şimdi gönder (deneme)" bildiriminde her alıcının durumu ve atlanma nedeni ("x: atlandı (neden)") yazıyor (önizlemede zaten vardı). `report_deliveries` için BEFORE UPDATE tetikleyicisi eklendi ("Teslim kaydı değiştirilemez."). Silme (abonelik silinince zincirleme silme) serbest. |
| 11 | İkram raporunda reçete bağlantısı | Ürün kırılımında maliyeti bilinmeyen kalemi olan satırın "Maliyeti bilinen kalem" hücresinde "Reçeteye git" bağlantısı çıkıyor (`/panel/stok/receteler?ara=<ürün>`). |
| 12 | Saatlik ve günlük satışta önceki haftanın aynı günüyle kıyas | Zaman kırılımı raporunda saat ve gün kovalarına (ödeme tipi kırılımı hariç) "Önceki haftanın aynı günüyle kıyas" bölümü eklendi: Bu dönem, Bir hafta önce, Fark, Değişim %. Gün kovasında her gün bir hafta önceki günle karşılaştırılıyor. Ürün/kategori süzgeci varsa kalem cirosu kullanılıyor. |

Kısmen kalan (madde 2): Gün maliyeti kart (hammadde) maliyetinde tarihli. Reçetenin kendisi (hangi hammaddeden ne kadar) bugünkü sürüm, çünkü reçete geçmişi tutulmuyor. Bu nota yazıldı.

## Testler

- Sunucu tip denetimi: temiz. Web tip denetimi: temiz.
- Sunucu birim testleri: 233 dosya, **2242/2242** geçti (yeni `src/sales/s-rapor.spec.ts`: 5 test). Var olan iki birim testi yeni sorguya göre güncellendi: `pos-g5.spec.ts` (kıyas bölümünün iki sorgusu sahte sıraya eklendi) ve `rapor2.spec.ts` (sahte işleme `channelSettlement` eklendi).
- DB testleri (PG 54456), 8 dosya, **71/71** geçti: `s-rapor` (yeni, 5 test: tarihli royalty, hakediş + kanal payları, bir hafta önceyle kıyas, teslim kaydı tetikleyicisi, panoda ortalama sepet), `report-delivery` (ek denetimi eklendi: XLSX adı ve ZIP imzası), `report-network`, `rapor2`, `pano-home`, `phase51`, `intraday`, `rls-coverage`. Birleştirmeden sonra hepsi yeniden koşuldu.
- Web: ilgili dizinler (design, pano, sales-reports, report-delivery, lib, charts, stock) 392 testten 391'i geçti, yeni `sRapor.test.tsx` 2/2 geçti. Düşen tek test `src/lib/rehber.test.tsx` "her sayfanın elle yazılmış turu var". Eksik turlar başka ekiplerin sayfalarına ait (ör. `/panel/bildirimler`), bu dal yeni sayfa eklemedi. Ortak dalda da düşüyordu.
- Bütün web testleri: 340 dosya, 3374 testten 3369'u geçti. Düşen 5 testin biri yukarıdaki rehber testi. Kalan 4'ü POS testleri (`posCatalogExtras`, `PosScreen`, `PosScreenD1c`, `PosTicketOps`); bu dal POS'a dokunmadı. Bu 4 dosya tek başına koşulunca 105/105 geçti, yani tam suite yükü altında zaman aşımına düşüyorlar.

## Kodla kapanmayanlar

- Gerçek e-posta sağlayıcısıyla ekli gönderim denenmedi. Dört sağlayıcının istek gövdesi sahte istekle sınandı, sağlayıcının eki kabul ettiği canlıda görülmeli.
- Pano canlı akışı tarayıcıda gözle denenmedi. Sunucu ucu tip denetiminden geçti ama ona özel bir e2e testi yok (SSE uzun bağlantı). İstemci bağlantısı var olan `connectLive` yoluyla kuruluyor.

## Yapılmayanlar / riskler

- Hakediş karşılaştırması yalnız dönemi rapor aralığının tamamen içinde kalan kayıtları sayıyor. Taşan kayıtlar sayılıp notta belirtiliyor, gün oranıyla bölüştürülmüyor (bölüştürme yanıltıcı olur).
- Royalty "oran tanımlı değil" günleri royalty'ye katılmıyor (sıfır sayılıyor). Bu not olarak yazılıyor.
- İkram reçete bağlantısı yalnız ürün kırılımında var (garson ya da gün kırılımında satır birden çok ürünü topluyor).
- Kıyas bölümü "haftalık ürün" görünümünde (weekly=yes) eklenmedi, çünkü o görünüm zaten 7 günü yan yana koyuyor.

## Çakışma beklenen dosyalar

`apps/api/prisma/schema.prisma`, `apps/api/src/db/tenant-filter.ts`, `apps/api/src/audit/audit.ts`, `apps/api/src/sales/sales-depth.service.ts`, `apps/api/src/sales/report-network.controller.ts`, `apps/api/src/overview/pano.controller.ts`, `apps/api/src/overview/pano.service.ts`, `apps/api/src/mail/providers.ts`, `apps/web/src/design/tokens.ts`, `apps/web/src/pages/panel/pano/PanoSection.tsx`, `apps/web/src/pages/panel/pano/PanoPeopleCards.tsx`, `apps/web/src/pages/panel/ShiftCalendarViews.tsx`, `apps/web/src/components/assistant/AssistantPanel.tsx`, `apps/web/src/pages/panel/sales-reports/SalesReportPage.tsx`, `apps/web/src/lib/salesReports.ts`.
