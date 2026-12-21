# u-rapor-satis: satış raporlarında üstünlük

Dal `kardo/u-rapor-satis` (ortak dal `kardo/ustunluk` üstünde). Göç: `20270301161000_u_rapor_satis`.

Yeni tablo `sales_report_settings` (hesap başına tek satır: ödeme kesinti oranları, indirim eşiği, olağandışı ikram ölçüsü, personel-saat alt eşiği). RLS açık ve zorunlu, `tenant_isolation` politikası, `tenant-filter.ts` kaydı var. Okuma `SALES_VIEW`, yazma `SALES_MANAGE` ister. Her değişiklik `sales.report_thresholds_set` olarak işlem geçmişine yazılır. Uç: `GET/PUT /sales-report-settings`. Ekran: rapor sayfasında "Eşikler ve kesintiler" penceresi (kasa özeti, zaman kırılımı, indirimler, olağandışı ikram, personel-saat raporlarında).

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| 28 Satış grafiği / rapor aboneliği | Grafik e-postada görsel olarak gidiyordu | Abonelikte yalnız tablo ve XLSX eki vardı | Yeni abonelik bölümü "Satış grafiği (görsel)". Günlükte saat saat, haftalıkta gün gün net ciro sütun grafiği, SVG eki olarak gider. Önizlemede görsel görünür. Paket gerekmez (`report-delivery/digest.ts` `salesChartSvg`, `report-subscriptions.service.ts` `chartFile`, `ReportDeliveryPage.tsx`) | Biz: grafik, XLSX ve tabloyla aynı e-postada gidiyor; boyut sınırı denetleniyor |
| 30 Kuver | Kişi başı ciroyu önceki haftanın aynı günüyle kıyaslıyordu | Kişi başı ciro vardı, kıyas yoktu | Günlük kırılımda "Geçen hafta aynı gün kişi başı" ve "Kişi başı değişim" sütunları, toplam satırı ve kart ipucu (`sales-depth.service.ts` `covers`) | Biz: kıyas yalnız kişi sayısı girilmiş fişlerle yapılıyor, eksik giriş ortalamayı bozmuyor |
| 33 Seçim grubu raporu | "Dönemde hiç seçilmeyen" listesi | Yalnız `option-groups` raporunda kart vardı | `option-sales` raporuna kart ve liste eklendi: etkin ürüne bağlı, açık, gizlenmemiş olduğu hâlde hiç seçilmeyen seçenekler, bağlı ürün sayısıyla (`option-reports.ts` `idleOptions`) | Biz: ürüne bağlı olmayan ya da gizlenen seçenek listeye girmiyor, yanlış aday çıkmıyor |
| 34 Opsiyon (ürün × seçenek) | Aynı liste | Yoktu | `product-options` raporunda ürün × seçenek düzeyinde hiç seçilmeyenler, kart ve liste (`idleProductOptions`) | Biz: ürün başına kırılım |
| 35 Menü bileşeni | Aynı liste | Yoktu | `set-components` raporunda dönemde satılan menünün bölümünde seçilebilen ama seçilmeyen bileşenler (`idleComponents`) | Biz: menü × bölüm × bileşen |
| 37 Ortalama seçimi | "Ortalamadan hariç" seçimi raporda görünüyordu | Ayar yalnız anasayfa panosuna uygulanıyordu; raporda hangi yöntemin kullanıldığı yazmıyordu | Şube gelir raporu ortalama hesabı ayarı işletme başına uyguluyor. Başlığın altında ve baskı başlığında "Ortalama hesap: …" notu (`sales-depth.service.ts` `branches`, `averageBasis`; `SalesReportPage.tsx`) | Biz: karışık işletmede hangi işletmede uygulandığını sayıyla yazıyor |
| 39–40 Personel matrisi | Hücrede ortalamadan sapma rengi | Pay vardı, sapma yoktu | Sunucu her hücreye sütunun garson başına ortalamasından sapmasını (`dev_<sütun>`) yazıyor, "Ortalamadan belirgin sapan hücre" kartı. Ekranda ±%25 ve üstü yeşil/kırmızı zemin, tema rengiyle, ekran okuyucu metniyle (`staffDeviation`, `ReportCell`) | Biz: "Garson bilgisi yok" satırı ortalamaya katılmıyor, eşik notta yazıyor |
| 42 Ödeme tipi (kasa özeti) | POS sağlayıcı kesintisiyle net tahsilat | Brüt tutar vardı | Ödeme kırılımında Kesinti oranı, Tahmini kesinti, Net tahsilat sütunları, toplam ve kart (oranı girilmemiş tutarı ayrıca söyler). Oranlar pencerede girilir (`register`, `withFees`, `SalesThresholdsDialog.tsx`) | Biz: etiket eşleşmesi büyük/küçük harf ve ı/i farkından bağımsız; oranın bugünkü oranla tahmin olduğu notta |
| 43 Ödeme yöntemi (zaman kırılımı) | Aynı | Yoktu | `matrix` ödeme kırılımında "Kesinti sonrası net tahsilat" bölümü | Biz |
| 44 Kasa kapanış giderleri | Kasa açığı/fazlası aynı tabloda | Gider listesi ve kategori dağılımı vardı, kasa farkı ayrı rapordaydı | Gün × şube tablosu: kasa gideri, kasa açığı, kasa fazlası, kapanış durumu ve hükmü. Toplam satırı, kalemde "günün kasa farkı", dışa aktarmada sütun (`finance-reports.service.ts` `closingExpenseRows`, `FinanceReportsPage.tsx`) | Biz: fark gün raporuyla aynı hesapla (beyan − sistem, tolerans) |
| 45 İndirim | Personel başına eşik aşımı uyarısı | Personel kırılımı vardı, eşik yoktu | Oran ve/veya dönem tutarı eşiği. Aşan personel "Eşik uyarısı" sütununda nedeniyle, "Eşiği aşan personel" kartı ve bölümü (ad/sebep kırılımında da) (`discounts`, `discountAlert`) | Biz: iki tür eşik, sunucu işaretliyor |
| 56 Şube satış adetleri | Şube başına önceki dönem değişimi | Matris vardı, kıyas yoktu | Aynı uzunluktaki önceki dönemle şube başına bu dönem / önceki / fark / değişim bölümü, aynı süzgeçlerle (`network-reports.ts` `branchChange`) | Biz: adet ya da ciro ölçüsüyle, şube kapsamı süzülüyor |
| 58 Rapor aboneliği uyarıları | Olağandışı ikram ve personel-saat eşiğini aşanı uyarı olarak gönderiyordu | Raporlar vardı, abonelikte yoktu | Yeni abonelik bölümü "Eşik uyarıları": olağandışı ikram yapan personel-günler ve saat başı cirosu alt eşiğin altındaki personel, aboneliğin sahibinin yetkisiyle. Uyarı yoksa "Uyarı yok" yazar, eşik tanımsız ya da yetki yoksa nedenini söyler. XLSX ekinde "Uyarılar" sayfası. Olağandışı ikram raporu varsayılanı ve personel-saat raporundaki "Eşik uyarısı" sütunu da ayardan (`report-subscriptions.service.ts` `alertsOf`, `treatLimits`, `staffHours`) | Biz |

## Yapılmayanlar

- Grafik eki SVG. Bazı e-posta istemcileri SVG eki önizlemesinde göstermeyebilir, dosya açılınca görünür. PNG üretmek paket gerektirdiği için yapılmadı.
- Net tahsilat bugünkü oranla hesaplanıyor. Tarihli oran geçmişi yok (royalty'deki gibi). Bankanın gerçek kesintisiyle mutabakat yok.
- Personel matrisinde sapma eşiği sabit (%25). Kullanıcı ayarı değil.
- Gerçek e-posta sağlayıcısıyla gönderim denenmedi. Sınamalar sahte sağlayıcı ve önizlemeyle yapıldı.
- Yeni menü satırı ve ortak bileşen metni yok. Çeviri gerekmedi, sayfa içi metinler Türkçe.

## Sınama

Komutlar `~/Projects/isletmekontrol-wt/agir.sh` ile, Node 22, `PG_PORT=54471`. Hepsi `origin/kardo/ustunluk` birleştirildikten sonra koşuldu.

- API tip denetimi `npx tsc --noEmit -p tsconfig.json` (8 GB): 0 hata.
- Web tip denetimi: 0 hata.
- API birim (`jest --selectProjects unit`): 252 dosya, 2365/2365. Yeni: `src/sales/u-rapor-satis.spec.ts`, `digest.spec.ts` ek bölümü. `kiyas.spec.ts` ve `pos-g5.spec.ts` sahte işlemine yeni model alanları eklendi.
- db (`test:local --selectProjects db`, 21 dosya: `u-rapor-satis`, `report-network`, `finance`, `pos-options-d1c`, `rls-coverage`, `report-delivery`, `sales-depth`, `s-rapor`, `rapor2`, `pos-options`, `pos-report-integrity`, `cila-5`, `franchise-office`, `pos-catalog-d1b`, `pos-catalog-e09`, `pos-catalog`, `pos-eksik-g5`, `pos-ops-kalem`, `pos-quick-sale`, `pos-tables`, `pos-unpaid`): 282/284. Düşen 2 sınama aşağıda; `rls-coverage` geçti.
- Web (`vitest run` sales-reports, finance, report-delivery klasörleri + `rehber.test.tsx`, `design.test.tsx`, `kabuk2.test.tsx`, `src/i18n`): 27 dosya, 264/264 (i18n 21/21). Yeni: `uRaporSatis.test.tsx`.

Ortak dalda da düşen iki sınama (benim değişikliğimden önce de düşüyor, kodumla ilgisiz; `origin/kardo/ustunluk` kaynağıyla ayrıca koşularak doğrulandı):
- `pos-options.e2e-spec.ts` › "seçim grupları: tanım ve dönemdeki kullanım…": Süt grubunun dönem adedi 5 bekleniyor, 0 geliyor.
- `pos-report-integrity.e2e-spec.ts` › "X-R15/14–25 … indirim süzgeçleri": indirim adı "Manuel İndirim" bekleniyor, rapor "Elle indirim (adsız)" yazıyor.

## Bizde zaten daha iyi olanlar

- Bütün eşikler ve oranlar sunucuda uygulanıyor, hesaplar arası yalıtım RLS ile. Değişiklik işlem geçmişinde öncesi/sonrası ile duruyor.
- Hiç seçilmeyen listeleri tanımdaki gizleme ve arşivi dikkate alıyor. Yanlış "satılmıyor" adayı çıkmıyor.
- Kasa açığı/fazlası kasa kapanışındaki aynı hesapla (tolerans, satış ekranı anlık görüntüsü) geliyor. Ayrı ve tutarsız bir hesap yok.
- Abonelik uyarıları aboneliğin sahibinin yetkisiyle hesaplanıyor. Yetki yoksa veri sızmıyor, nedeni yazıyor.

## Ortak dalla ikinci birleştirme (uç `93061c65`)

`digest.ts` ve `report-subscriptions.service.ts` dosyalarında u-rapor-isletme ile çakışma çıktı, iki taraf da korundu. `SECTION_KEYS` artık şunları içeriyor: totals, branches, products, categories, payments, hours, franchise, budget, mobile, chart, alerts. `budgetOf`, `mobileOf` ve `alertsOf` ayrı işlevler olarak duruyor, `try/catch` blokları ayrı. `schema.prisma` dosyasında iki model de var.

Birleştirmeden sonra koşulanlar:
- API ve web tip denetimi: 0 hata.
- API birim: 264 dosya, 2418/2418.
- db (`report-delivery`, `u-rapor-isletme`, `u-rapor-satis`, `report-network`, `rls-coverage`, `pos-options`, `pos-report-integrity`, `finance`, `pos-options-d1c`): 9 dosya, 134/134. Önceden düşen iki sınama ortak daldaki düzeltmeyle geçiyor.
- Web (report-delivery, sales-reports, `src/i18n`): 10 dosya, 119/119.
