# k-kredi: kapanış turu raporu

Dal `kardo/k-kredi` (`origin/kardo/ustunluk` ucundan; iki kez birleştirildi, son birleştirme `2215d55e` rol şablonu düzeltmesini ve rehber sıkılaştırmasını içerir). Göç aralığı 20270301155000–155999, PG kapısı 54465. Kaynak satırlar: `denetim2-a.md` 46 ve 51, `denetim2-c.md` 59 ve 71, `denetim2-d.md` P6.

## Kapanan maddeler (4 / 4)

### 1. Yapay zekâ kredisi satın alma (a: 46, c: 71)

- **API:** `GET /ai/credit-packs` (paketler, KDV dahil tutar, son 30 gün kullanımı, öneri), `POST /ai/credit-packs/purchase` (`pack`, `expectedTotalKurus`), `GET /ai/credit-packs/purchases` (geçmiş, fatura durumu). Dosyalar: `apps/api/src/ai/credit-packs.ts`, `apps/api/src/ai/credit-purchase.controller.ts`, `apps/api/src/billing/billing.service.ts` (`buyAiCredits`, `aiCreditPurchases`).
- **Tahsilat:** abonelik ödemeleriyle aynı `PaymentProvider` arayüzü (`startCheckout`). Ödeme `payments` tablosunda yeni `AI_CREDITS` türüyle tutulur; sağlayıcı sayfası, bildirim (`handleEvent`) ve dönüş (`handleReturn`, kredi sekmesine `?odeme=` ile döner) aynı yoldan sonuçlanır. Başarılı ödemede kredi aynı işlemde `ai_credit_entries`'e yeni `PURCHASE` hareketi olarak yazılır (`purchase:<ödeme>` tekil anahtarı, ikinci kez yazılmaz).
- **Fatura kaydı:** `issueInvoice` → `InvoiceService` (abonelik faturasıyla aynı kayıt ve kesim yolu); faturada "Yapay zekâ kredisi paketi (tek seferlik, süresiz)" notu. Makbuz e-postası da aynı yoldan.
- **Kendi anahtarı:** etkin kendi anahtarı olan hesapta `hidden: true`, satın alma 403; ekranda bölüm hiç çizilmez.
- **Kurallar:** yalnız hesap sahibi öder; fatura bilgisi yoksa 400; ekrandaki tutar değiştiyse 409; yarım kalan kredi ödeme sayfası varken 30 dakika ikinci ödeme açılmaz. Bekleyen kredi ödemesi abonelik yenilemesini bekletmez (`pendingPayment` `AI_CREDITS`'i saymaz).
- **Ekran:** `AiCreditPurchase.tsx` yapay zekâ ▸ Kredi sekmesinde; abonelik sayfasının ödeme geçmişinde "Yapay zekâ kredisi, N kredi" satırı; kredi hareketlerinde "Satın alınan paket".
- **Kardo'da olmayan fazlalık: "kullanım hızına göre tahmini yetme süresi ve önerilen paket".** Son 30 günde ücretsiz krediyi aşan kullanım hızına göre her paketin kaç gün yeteceği yazılır, bir aylık taşmayı karşılayan en küçük paket "Size önerilen" diye işaretlenir. Ayrıca satın alma geçmişinde fatura numarası ya da durumu görünür.
- **Kodla kapanmaz:** gerçek tahsilat iyzico canlı hesabı ister. Testler sahte sağlayıcıyla (`FakePaymentProvider`) yapıldı; para çekilmedi. Paket fiyatları (500 kredi 250 TL, 2.000+200 kredi 900 TL, 5.000+750 kredi 2.000 TL; KDV hariç) varsayımdır, `credit-packs.ts`'te tek yerde durur; ticari karar sahibince onaylanmalı.

### 2. Ciro bütçesini Excel'den içe ve Excel'e dışa aktarma (c: 59)

- **API:** `GET /sales-targets/export` (xlsx), `POST /sales-targets/import` (`rows`, `dryRun`, `fileName`). Dosyalar: `apps/api/src/sales/targets-io.ts` (saf mantık), `targets.service.ts` (`exportTargets`, `importTargets`), `targets.controller.ts`.
- Dosya düzeni: İşletme, Şube, Şube kimliği, Pazartesi…Pazar (TL), Bildirim eşiği (%). Dışa aktarılan dosya değiştirilip aynen geri yüklenebilir. Şube önce kimlikle, sonra adla eşleşir; aynı ad iki işletmede varsa "İşletme" sütunu istenir. Türkçe (`18.450,50`) ve noktalı tutarlar okunur. Hatalı satır varsa hiçbir şey yazılmaz; saat ve gün içi uyarı ayarları korunur; yetkisiz şube, yinelenen satır ve eksik gün sütunu ayrı hata verir. Denetim kaydı `sales.targets_imported`.
- **Ekran:** Satışlar ▸ Ciro hedefleri başlığında "Excel'e aktar" ve "Excel'den yükle"; yükleme önce önizleme penceresi açar (yeni / değişecek / aynı / hatalı, değişen günler "Sal 1.000 ₺ → 2.000 ₺"), dar ekranda `ResponsiveTable` kartı. Dosya tarayıcıda okunur (`lib/sheet.ts`), sunucuya yalnız tablo gider.
- **Kardo'da olmayan fazlalık: "son 4 haftanın gerçekleşen ortalaması sayfası" ve "değişiklik önizlemesi".** Dışa aktarılan dosyanın ikinci sayfası her şubenin son 4 haftadaki aynı günün gerçekleşen ortalama net cirosunu verir; içe aktarma uygulanmadan önce satır satır ne değişeceğini gösterir.
- Not: bizim "ciro bütçesi" karşılığımız haftanın günlerine göre şube hedefidir (aylık bütçe tablosu yok); aktarım bu modelin üstünde kuruldu. 4 hafta ortalaması şubenin "gün kayması" (`shiftMinutes`) ayarını hesaba katmaz, takvim günüyle hesaplar.

### 3. Davet yenileme (d: P6)

- **API:** `POST /invitations/:id/resend` (`MEMBER_MANAGE`, doğrulanmış e-posta). Bekleyen ya da süresi dolmuş davete yeni gizli değer üretilir, eski bağlantı geçersiz olur, süre bugünden 7 gün uzar, e-posta yeniden gider. `GET /invitations` artık `expired`, `sendCount`, `lastSentAt` döner. Göç: `invitations.send_count`, `last_sent_at`. Denetim kaydı `invitation.resent`.
- **Ekran:** Kişiler ▸ bekleyen davetlerde "Yeniden gönder" düğmesi, "Süresi doldu" işareti, "3 kez gönderildi, son …" bilgisi; yeniden gönderilince yeni bağlantı kopyalanabilir gösterilir.
- **Kardo'da olmayan fazlalık: "eski bağlantıyı geçersiz kılma ve gönderim sayacı".** Yenilemede eski bağlantı çalışmaz (sızmış bağlantı kapanır); davet başına gönderim sayısı ve son gönderim görünür; 5 dakikadan sık ve 10 kezden fazla gönderim engellenir.

### 4. POS onay talepleri: talep eden ve tarih süzgeci (a: 51)

- Durum: denetim "talep eden süzgeci yok" diyordu; kodda Onay talepleri sayfasında (`pages/pos/ApprovalPage.tsx`) "Talep eden" ve tarih aralığı süzgeci zaten vardı, ama yalnız tarayıcıda süzüyordu ve sunucu bütün talepleri tarihsiz döndürüyordu. Onay geçmişinde (`PosApprovalsPage.tsx`) "İsteyen" ve tarih de vardı. Denetim bu noktada eksik okumuş.
- Yapılan: `GET /pos/approvals?from&to&requester` sunucuda süzer (bekleyen talep tarihten bağımsız her zaman gelir; ters aralık 400). Ekran seçilen İstanbul gününün sınırlarını ve seçilen kişinin kimliğini gönderir.
- **Kardo'da olmayan fazlalık: "talep edene göre özet".** Geçmiş sekmesinde kişi başına talep, onaylanan, reddedilen, süresi dolan, onay oranı ve toplam tutar tablosu (`RequesterTable.tsx`, dar ekranda kart); satıra basınca liste o kişiye süzülür.

## Göçler

- `20270301155000_ai_kredi_satin_alma`: `PaymentKind` += `AI_CREDITS`, `AiCreditKind` += `PURCHASE`, `payments.ai_credits`, `payments.ai_pack`.
- `20270301155100_davet_yenileme`: `invitations.send_count` (varsayılan 1), `invitations.last_sent_at`.

Yeni tablo yok (RLS ve `tenant-filter.ts` değişmedi).

## Test sonuçları

- API tip denetimi (`tsc --noEmit`): hatasız.
- Web tip denetimi (`tsc --noEmit`): hatasız.
- API birim (jest unit; yeni `credit-packs.spec.ts`, `targets-io.spec.ts`, `requester-summary.spec.ts` + ilgili `billing.spec`, `invoice.spec`, `invitation-token.spec`, `targets.spec`, `ai.spec`): 63/63 geçti.
- API veritabanı (PG 54465; yeni `test/k-kredi.e2e-spec.ts` 9 test + `billing`, `billing-reconcile`, `billing-notices`, `ai`, `pos-approval-remote`, `cost-targets`, `account-security`, `rls-coverage`): 9/9 dosya, 130/130 test geçti.
- Web (vitest), son birleştirmeden sonra: `rehber.test.tsx` 13/13 geçti. `rehber` + `design` + yeni `kKredi.test.tsx` + `pages/panel/ai` + `ApprovalExtra`: 93/94. Düşen tek test `design.test.tsx` "kaynak dosyalarda #rrggbb renk yok": `components/Barcode128.tsx:21`, `components/assistant/AssistantPanel.tsx:91`, `components/charts/chartExport.tsx:39`, `pages/panel/ShiftCalendarViews.tsx:755`, `pages/panel/report-delivery/ReportDeliveryPage.tsx:584`. Hiçbiri bu dalın dosyası değil; ortak dalda da aynı satırlar var.
- `pages/pos` bütün klasör paralel koşuda 9 test zaman aşımıyla düştü (`PosScreen`, `PosScreenD1c`, `RemoteApproval`); bu üç dosya tek işçiyle yeniden koşunca 63/63 geçti. Yük kaynaklı, kod hatası değil.
- Önceki ara koşu (birleştirme öncesi): ilgili 10 web dosyasında 145/146 (aynı renk testi).

## Çakışma beklenen dosyalar

- `apps/api/prisma/schema.prisma` (enum ve sütun eklemeleri: `PaymentKind`, `AiCreditKind`, `Payment`, `Invitation`).
- `apps/api/src/billing/billing.service.ts` (`CHECKOUT_KINDS`, `pendingPayment`, `finishPayment`, `handleReturn`, `runCheckout` dönüş adresi parametresi).
- `apps/api/src/audit/audit.ts` (iki etiket satırı eklendi).
- `apps/api/src/ai/ai.parts.ts` (denetleyici eklendi), `apps/api/src/ai/ai-ledger.ts`, `ai.service.ts`, `ai.dto.ts` (`PURCHASE` etiketi).
- `apps/api/src/members/members.service.ts`, `members.controller.ts`; `apps/api/src/sales/targets.service.ts`, `targets.controller.ts`, `dto.ts`; `apps/api/src/pos/remote-approval.service.ts`, `remote-approval.controller.ts`.
- `apps/web/src/api/types.ts`, `apps/web/src/lib/ai.ts`, `pages/panel/BillingPage.tsx`, `pages/platform/labels.ts`, `pages/panel/PeopleDialogs.tsx`, `pages/panel/SalesTargets.tsx`, `pages/panel/ai/AiCreditsTab.tsx`, `pages/pos/ApprovalPage.tsx`, `pages/pos/approvals.ts`.

## Yapılmayanlar

- Gerçek ödeme sağlayıcısıyla tahsilat ve gerçek e-Arşiv faturası: kodla kapanmaz (iyzico canlı hesabı ve entegratör ister).
- Kayıtlı karttan tek tıkla (ödeme sayfasız) kredi çekimi: yapılmadı; her satın alma sağlayıcının ödeme sayfasından geçer (sağlayıcı kayıtlı kartı orada sunar). Gerekçe: kayıtlı kart çekiminin uzlaştırma yolu (`billing_stuck_payments`, `settleSavedCharge`) yalnız yenileme ve fark ödemelerine göre yazılmış; ona dokunmak abonelik yenilemesini riske atardı.
- Otomatik yeniden yükleme (bakiye eşiğin altına inince kendiliğinden paket alma) ve kredi iadesi: yapılmadı.
- Aylık ciro bütçesi (ay bazında tutar) modeli: yok; aktarım mevcut haftalık gün hedefleri üstünde.
- Yeni sayfa açılmadığı için menüye satır ve yeni tur eklenmedi; yeni bölümlerde `data-tour` çapaları (`yz-kredi-satin-al`, `ciro-hedef-aktar`) var ama mevcut turlara adım eklenmedi.
- Tarayıcıda elle deneme yapılmadı; ekranlar tip denetimi ve birim testleriyle sınandı.
