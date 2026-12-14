# E14 · Rapor bütünlüğü

## Uygulama planı

Birleştirmede D·S1–3 ve D·P13 için fiş sıralaması, çevrimdışı süzgeçler ve sadakat sekmeleri birlikte korunacak. D·R4 ve X-R02–05 için indirim ayrıntısı, adet ve tarih seçimleri denetlenecek. D·E7 ve E·S-09 için kuyruk ve son tahsilatın para üstü testleri birlikte koşulacak.

1. D·P13 ve X-L04 için personel puanını müşteri sadakatinden ayır, adisyondan fişe in.
2. D·S2 gün defterini 92 gün ve açık adisyonlarla doğrula. X-R01 için satış, KDV, ikram, atık, kanal ve personel ayrımını fişle karşılaştır.
3. X-R15 için satılan, iptal edilen, atık ve kayda girmeden silinen kalemleri ayır.
4. D·S1, D·S3, D·R2–4, D·R6, B·R267 ve X-R16 için süzgeç, gezinme ve dosya işlemlerini tamamla.
5. X-R00, X-R02–06 ve X-R08–13 için dönem, karşılaştırma, grafik, masa ve personel kırılımlarını tamamla.
6. F·P-01 (Y-6…9), X-L05 ve X-L06 için mevcut veriyi ve yetki sınırlarını doğrula.
7. Hesap yalıtımı, tutar, arayüz ve uç testlerini ekle. Sonuçları ve test sitesi adımlarını yaz.

Kıyas §2.12 içinde P0 yok. Aşağıdaki döküm §3 dahil P1 ve P2 ile sınırlı.

## Kıyas dökümü

Kıyas raporunun §2.12 tablosu §3 listesiyle ve §7 paket 14 ile karşılaştırıldı. 17 P1 ve 139 P2 satırı var. 67 YOK ve 89 KISMEN içinden 24 mevcut karşılık saptandı. Geri kalan 132 satırın 5’i izin kaynağına bağlı. İlk durum kıyas raporundaki durumdur. Dosya ve test anahtarları aşağıdadır. Uç testleri yazıldı, veritabanında henüz çalıştırılmadı.

### Dosya ve test anahtarları

- Satış için `apps/api/src/sales/sales-depth.service.ts`, `dto.ts`, `apps/web/src/lib/salesReports.ts` ve `apps/web/src/pages/panel/sales-reports/SalesReportPage.tsx`. Hesap işlemleri aynı API klasöründe `receipt-integrity.ts`, Grafik aynı sayfa klasöründe `ReportComparison.tsx`.
- Ödeme için `apps/api/src/pos/payment-reports.service.ts` ve `panel-tickets.controller.ts`. Sadakat için aynı klasörde `pos5-reports.service.ts`, `pos5-extras.dto.ts` ve `staff-points.controller.ts`. Her iki görünüm `apps/web/src/lib/posPayments.ts` ve `pages/panel/pos/PosPaymentReportsPage.tsx` içinde.
- İzin için `apps/api/prisma/schema.prisma`, `migrations/20270301001900_pos_rapor_sadakat_izin/migration.sql` ve `apps/api/src/db/tenant-filter.ts`. Bant `docs/pos-devir.md` içinde.
- Pano için `apps/api/src/pos/drawer/report.ts`, `apps/web/src/pages/pos/drawer/Panel.tsx`, `types.ts` ve `pages/panel/DailyOverview.tsx`. Fiş için `pages/panel/ReceiptsPage.tsx`. Finans için `pages/panel/finance/FinanceReportsPage.tsx`.
- Birim testi `apps/api/src/sales/receipt-integrity.spec.ts`. Uç testleri `apps/api/test/pos-report-integrity.e2e-spec.ts` ve `sales-depth.e2e-spec.ts`. Katalog testi `apps/api/test/pos-catalog.e2e-spec.ts:86`.
- Web testi `apps/web/src/pages/panel/sales-reports/reportIntegrity.test.tsx`. Ödeme, Fiş, Pano ve Finans testleri panel altında sırasıyla `pos/posPayments.test.tsx`, `receipts.test.tsx`, `overview.test.tsx` ve `finance/finance.test.tsx`.

### P1

| Kimlik | Madde | İlk durum | Sonuç | Dosya ve test |
|---|---|---|---|---|
| D·P13/01 | Puan ile satışlar | KISMEN | Personel puanı ve müşteri sadakati ayrı sekmeler, fiş bağlantısı | Sadakat · Uç, Web |
| D·S2/08 | Tarih aralığı | KISMEN | 92 iş günü, şube ve tarih korunarak açık adisyonlar | Satış · Uç, Web |
| D·S2/09 | Açık adisyonlara git | KISMEN | 92 iş günü, şube ve tarih korunarak açık adisyonlar | Satış · Uç, Web |
| X-R01/15 | KDV hariç tutar sütunu | YOK | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R01/16 | Atık adedi sütunu | YOK | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R01/26 | Çalışan satışlarını hariç tut | YOK | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-L04/01 | Sadakat adisyonları ekranı | YOK | Müşteri adisyonu, ilk indirim, iade, net ve fiş | Sadakat · Birim, Uç, Web |
| X-L04/02 | Adisyon no | YOK | Müşteri adisyonu, ilk indirim, iade, net ve fiş | Sadakat · Birim, Uç, Web |
| X-L04/03 | Tarih | YOK | Müşteri adisyonu, ilk indirim, iade, net ve fiş | Sadakat · Birim, Uç, Web |
| X-L04/04 | Müşteri | YOK | Müşteri adisyonu, ilk indirim, iade, net ve fiş | Sadakat · Birim, Uç, Web |
| X-L04/05 | Mod | YOK | Müşteri adisyonu, ilk indirim, iade, net ve fiş | Sadakat · Birim, Uç, Web |
| X-L04/06 | İndirim | YOK | Müşteri adisyonu, ilk indirim, iade, net ve fiş | Sadakat · Birim, Uç, Web |
| X-L04/07 | İşlemler | YOK | Müşteri adisyonu, ilk indirim, iade, net ve fiş | Sadakat · Birim, Uç, Web |
| X-L04/08 | Arama | YOK | Müşteri adisyonu, ilk indirim, iade, net ve fiş | Sadakat · Birim, Uç, Web |
| X-R15/23 | Masaya Eklenmedi süz | YOK | Satış, silinen kalem, atık ve taslak ayrı | Satış, Hesap · Birim, Uç, Web |
| X-R15/24 | Onaylandı süz | YOK | Satış, silinen kalem, atık ve taslak ayrı | Satış, Hesap · Birim, Uç, Web |
| X-R15/25 | Mutfağa Gönderilmeden Silindi rozeti | YOK | Satış, silinen kalem, atık ve taslak ayrı | Satış, Hesap · Birim, Uç, Web |

### P2

| Kimlik | Madde | İlk durum | Sonuç | Dosya ve test |
|---|---|---|---|---|
| B·R267/11 | Tümünü Seç düğmesi | YOK | Seçim gruplarını tek işlemle seç ve kapat | Satış · Web |
| B·R267/12 | Kapat düğmesi | YOK | Seçim gruplarını tek işlemle seç ve kapat | Satış · Web |
| D·S1/09 | Tümü | KISMEN | zaten var (`lib/receipts.ts:35–40,74–75, ReceiptsPage.tsx:330,390`). Durum kısayolu eklendi | Fiş · Fiş testi |
| D·S1/10 | Açık | KISMEN | zaten var (`lib/receipts.ts:35–40,74–75, ReceiptsPage.tsx:330,397`). Durum kısayolu eklendi | Fiş · Fiş testi |
| D·S1/11 | Kapalı | KISMEN | zaten var (`lib/receipts.ts:35–40,74–75, ReceiptsPage.tsx:330,397`). Durum kısayolu eklendi | Fiş · Fiş testi |
| D·S1/12 | Açılış | KISMEN | zaten var (`lib/receipts.ts:35–40,74–75, ReceiptsPage.tsx:330,397`) | Fiş · Fiş testi |
| D·S1/13 | Kapanış | KISMEN | zaten var (`lib/receipts.ts:35–40,74–75, ReceiptsPage.tsx:330,397`) | Fiş · Fiş testi |
| D·S1/14 | Oluşturulma saati | KISMEN | zaten var (`lib/receipts.ts:35–40,74–75, ReceiptsPage.tsx:330,397`) | Fiş · Fiş testi |
| D·S1/15 | Kapatılma saati | KISMEN | zaten var (`lib/receipts.ts:35–40,74–75, ReceiptsPage.tsx:330,397`) | Fiş · Fiş testi |
| D·S3/21 | POS Cihazı kaynağı | KISMEN | Kaynak seçimi ve ödeme XLSX dosyası | Ödeme · Birim, Ödeme testi, Uç |
| D·S3/22 | QR Ödeme kaynağı | KISMEN | Kaynak seçimi ve ödeme XLSX dosyası | Ödeme · Birim, Ödeme testi, Uç |
| D·S3/23 | TSM kaynağı | KISMEN | Kaynak seçimi ve ödeme XLSX dosyası | Ödeme · Birim, Ödeme testi, Uç |
| D·S3/24 | Kullanıcı kaynağı | KISMEN | Kaynak seçimi ve ödeme XLSX dosyası | Ödeme · Birim, Ödeme testi, Uç |
| D·S3/25 | XLSX İndir | KISMEN | Kaynak seçimi ve ödeme XLSX dosyası | Ödeme · Birim, Ödeme testi, Uç |
| D·R2/05 | Katalog değişimleri | KISMEN | zaten var (`catalog.service.ts:522, price-schedule.ts:36, sales-depth.service.ts:1595`) | Katalog testi |
| D·R3/06 | İkram sekmesi | KISMEN | İkram ve personel tüketimi arasında şube ve dönemle geçiş | Satış, Sadakat · Web |
| D·R3/07 | Personel sekmesi | KISMEN | İkram ve personel tüketimi arasında şube ve dönemle geçiş | Satış, Sadakat · Web |
| D·R4/04 | Kalemlere in | KISMEN | Manuel etiket, uygulamalar ve fişin kalemlerine geçiş | Satış · Uç |
| D·R4/08 | Manuel İndirim etiketi | KISMEN | Manuel etiket, uygulamalar ve fişin kalemlerine geçiş | Satış · Uç |
| D·R4/09 | Oran | KISMEN | zaten var (`sales-depth.service.ts:1660`) | Satış · Uç |
| D·R4/10 | Uygulama sayısı | KISMEN | Manuel etiket, uygulamalar ve fişin kalemlerine geçiş | Satış · Uç |
| D·R6/06 | Bölüme göre grup | KISMEN | Şube ve bölüm başlığı | Satış · Web |
| F·P-01/01 | Açık masa sayısı | KISMEN | Tekil masa, takipsiz ürün ve ciroya göre yoğun saat | Pano · Birim, Pano testi |
| F·P-01/02 | Açık tutar | KISMEN | zaten var (`Panel.tsx:28`) | Pano · Birim, Pano testi |
| F·P-01/03 | Ortalama adisyon | KISMEN | zaten var (`DailyOverview.tsx:334`) | Pano · Birim, Pano testi |
| F·P-01/04 | Kanal dağılımı | KISMEN | zaten var (`Panel.tsx:38`) | Pano · Birim, Pano testi |
| F·P-01/05 | Saatlik dağılım | KISMEN | zaten var (`DailyOverview.tsx:151`) | Pano · Birim, Pano testi |
| F·P-01/06 | Ödeme dağılımı | KISMEN | zaten var (`PeriodSales.tsx:170`) | Pano · Birim, Pano testi |
| F·P-01/07 | En çok satanlar | KISMEN | zaten var (`PeriodSales.tsx:135`) | Pano · Birim, Pano testi |
| F·P-01/08 | Kritik stok | KISMEN | zaten var (`PanoSection.tsx:328`) | Pano · Birim, Pano testi |
| F·P-01/09 | Fire sayısı | KISMEN | zaten var (`PanoSection.tsx:329`) | Pano · Birim, Pano testi |
| F·P-01/10 | Fire değeri | KISMEN | zaten var (`PanoSection.tsx:329`) | Pano · Birim, Pano testi |
| F·P-01/11 | Takipsiz ürün sayısı | KISMEN | Tekil masa, takipsiz ürün ve ciroya göre yoğun saat | Pano · Birim, Pano testi |
| F·P-01/12 | İzin talepleri | KISMEN | zaten var (`today.service.ts:287`) | Pano · Birim, Pano testi |
| F·P-01/16 | Ödenmemiş tutar | KISMEN | zaten var (`Panel.tsx:29`) | Pano · Birim, Pano testi |
| F·P-01/17 | Karşılaştırma aralığı | KISMEN | zaten var (`PeriodSales.tsx:21,41`) | Pano · Birim, Pano testi |
| F·P-01/18 | En yoğun saat | KISMEN | Tekil masa, takipsiz ürün ve ciroya göre yoğun saat | Pano · Birim, Pano testi |
| X-R00/09 | Son 2 ay | YOK | Dönem kısayolları ve elle uygulama | Satış · Web |
| X-R00/10 | Son 3 ay | YOK | Dönem kısayolları ve elle uygulama | Satış · Web |
| X-R00/11 | Son 6 ay | YOK | Dönem kısayolları ve elle uygulama | Satış · Web |
| X-R00/18 | Tarihi uygula | KISMEN | Dönem kısayolları ve elle uygulama | Satış · Web |
| X-R00/19 | Tarih seçimini temizle | KISMEN | Dönem kısayolları ve elle uygulama | Satış · Web |
| X-R00/22 | Son 1 yıl | YOK | Dönem kısayolları ve elle uygulama | Satış · Web |
| X-R00/23 | Son 2 yıl | YOK | Dönem kısayolları ve elle uygulama | Satış · Web |
| X-R01/14 | KDV yüzdesi sütunu | YOK | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R01/17 | POS sekmesi | KISMEN | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R01/18 | Paket sekmesi | KISMEN | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R01/19 | Platform filtresi | KISMEN | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R01/24 | İkram toplam kartı | KISMEN | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R01/27 | Silinmiş ürünleri göster | YOK | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R01/28 | KDV hariç toplam kartı | YOK | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R01/29 | Atık toplam kartı | YOK | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R01/30 | Paket satışlarını dahil et | KISMEN | Fiş karşılaştırması, atık ve satışı ayıran döküm | Satış, Hesap · Birim, Uç, Web |
| X-R02/06 | Gün başına sayfa | YOK | Yedi günlük görünüm ve adedi tutarla eşleştirme | Satış · Uç, Web |
| X-R02/07 | Minimum adet filtresi | YOK | Yedi günlük görünüm ve adedi tutarla eşleştirme | Satış · Uç, Web |
| X-R02/08 | Yedi günlük sınır | KISMEN | Yedi günlük görünüm ve adedi tutarla eşleştirme | Satış · Uç, Web |
| X-R02/09 | Adetle tutarı aynı hücrede göster | KISMEN | Yedi günlük görünüm ve adedi tutarla eşleştirme | Satış · Uç, Web |
| X-R03/05 | Günlük ortalama adet | KISMEN | 24 saat için günlük ortalama ve grafik | Satış, Grafik · Uç, Web |
| X-R03/06 | Günlük ortalama ciro | KISMEN | 24 saat için günlük ortalama ve grafik | Satış, Grafik · Uç, Web |
| X-R03/07 | Yoğun saat | KISMEN | 24 saat için günlük ortalama ve grafik | Satış, Grafik · Uç, Web |
| X-R03/08 | Çubuk grafik | KISMEN | 24 saat için günlük ortalama ve grafik | Satış, Grafik · Uç, Web |
| X-R03/09 | Çizgi grafik | YOK | 24 saat için günlük ortalama ve grafik | Satış, Grafik · Uç, Web |
| X-R03/10 | Grafiği indir | YOK | 24 saat için günlük ortalama ve grafik | Satış, Grafik · Uç, Web |
| X-R03/11 | Saatlik ortalama grafiği | KISMEN | 24 saat için günlük ortalama ve grafik | Satış, Grafik · Uç, Web |
| X-R04/01 | Ürün seç | KISMEN | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/02 | Kategori seç | KISMEN | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/03 | Gün | KISMEN | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/04 | Saat | KISMEN | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/05 | Hafta | KISMEN | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/06 | Ay | KISMEN | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/07 | Renkli seri lejandı | YOK | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/08 | Çubuk ve çizgi geçişi | YOK | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/09 | Grafik indirme | YOK | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/10 | Kategori ağacından çoklu seç | YOK | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/11 | Ağaçta ara | YOK | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/12 | Tümünü seç | YOK | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/13 | Temizle | YOK | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/14 | Tamam | YOK | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/15 | Kategorileri ürünlere genişlet | YOK | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/16 | Her ürün ayrı seri | KISMEN | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R04/17 | Her kategori ayrı seri | KISMEN | Ürün ve kategori serileri, ağaç ve grafik | Satış, Grafik · Uç, Web |
| X-R05/09 | Arşivli kategorileri göster | YOK | Arşiv süzgeci ve seçimsiz durum | Satış · Web |
| X-R05/23 | Seçili günlerin tümünü temizle | YOK | Arşiv süzgeci ve seçimsiz durum | Satış · Web |
| X-R05/24 | Seçimsiz takvimde boş durum | YOK | Arşiv süzgeci ve seçimsiz durum | Satış · Web |
| X-R06/01 | Ürün | KISMEN | Ürün başına kuver ve birim satış fiyatı | Satış, Grafik · Uç, Web |
| X-R06/02 | Kuver ortalaması | KISMEN | Ürün başına kuver ve birim satış fiyatı | Satış, Grafik · Uç, Web |
| X-R06/03 | Fiyat ortalaması | KISMEN | Ürün başına kuver ve birim satış fiyatı | Satış, Grafik · Uç, Web |
| X-R06/04 | Çift eksen | YOK | Ürün başına kuver ve birim satış fiyatı | Satış, Grafik · Uç, Web |
| X-R06/05 | Çizgi | YOK | Ürün başına kuver ve birim satış fiyatı | Satış, Grafik · Uç, Web |
| X-R06/06 | Grafik indir | YOK | Ürün başına kuver ve birim satış fiyatı | Satış, Grafik · Uç, Web |
| X-R06/07 | Çubuk | KISMEN | Ürün başına kuver ve birim satış fiyatı | Satış, Grafik · Uç, Web |
| X-R08/09 | Tüm bölümleri aç | YOK | Bölüm cirosu, toplu açma ve kapatma, fiş ve ürün sayıları | Satış · Uç, Web |
| X-R08/10 | Tüm bölümleri kapat | YOK | Bölüm cirosu, toplu açma ve kapatma, fiş ve ürün sayıları | Satış · Uç, Web |
| X-R08/11 | Bölüm cirosu başlığı | YOK | Bölüm cirosu, toplu açma ve kapatma, fiş ve ürün sayıları | Satış · Uç, Web |
| X-R08/15 | Masa sekmesi | KISMEN | zaten var (`lib/salesReports.ts:307`) | Satış · Uç, Web |
| X-R08/16 | Take Away sekmesi | KISMEN | zaten var (`lib/salesReports.ts:308`) | Satış · Uç, Web |
| X-R08/17 | Fiş sayısı kartı | KISMEN | Bölüm cirosu, toplu açma ve kapatma, fiş ve ürün sayıları | Satış · Uç, Web |
| X-R08/18 | Ciro kartı | KISMEN | zaten var (`sales-depth.service.ts:1431`) | Satış · Uç, Web |
| X-R08/28 | Ürün sayısı | KISMEN | Bölüm cirosu, toplu açma ve kapatma, fiş ve ürün sayıları | Satış · Uç, Web |
| X-R09/08 | Hücrede kişinin satış yüzdesi | YOK | Garsonun satır toplamı içindeki pay | Satış · Uç, Web |
| X-R10/07 | Menü satışlarını dahil et | YOK | Menü seçimi, kategori ağacı ve paylar | Satış, Grafik · Uç, Web |
| X-R10/08 | Seçilen kategorilerin yüzdesi | YOK | Menü seçimi, kategori ağacı ve paylar | Satış, Grafik · Uç, Web |
| X-R10/09 | Çoklu kategori ağacı | YOK | Menü seçimi, kategori ağacı ve paylar | Satış, Grafik · Uç, Web |
| X-R11/01 | Gelir gider karşılaştırma | KISMEN | Gelir ile gider aynı zaman ekseninde | Finans, Grafik · Web, Finans testi |
| X-R11/02 | Günlük | KISMEN | Gelir ile gider aynı zaman ekseninde | Finans, Grafik · Web, Finans testi |
| X-R11/03 | Haftalık | KISMEN | Gelir ile gider aynı zaman ekseninde | Finans, Grafik · Web, Finans testi |
| X-R11/04 | Aylık | KISMEN | Gelir ile gider aynı zaman ekseninde | Finans, Grafik · Web, Finans testi |
| X-R11/05 | Yıllık | KISMEN | Gelir ile gider aynı zaman ekseninde | Finans, Grafik · Web, Finans testi |
| X-R12/01 | Ödeme yöntemi | KISMEN | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R12/02 | Günlük | KISMEN | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R12/03 | Haftalık | KISMEN | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R12/04 | Aylık | KISMEN | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R12/05 | Yıllık | KISMEN | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R12/06 | Aramalı çoklu yöntem | YOK | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R12/07 | Tüm yöntemleri seç | YOK | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R12/08 | Entegrasyonlarda çoklu arama | YOK | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R12/09 | Tüm entegrasyonları seç | YOK | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R12/10 | Entegrasyon seçimini kapat | YOK | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R12/11 | Yöntem seçimini kapat | YOK | Ödeme ve entegrasyon serileri, çoklu arama | Satış, Grafik · Uç, Web |
| X-R13/07 | Aynı saate kadar anahtarı | KISMEN | Aynı saate kadar aç ve kapat | Satış · Web |
| X-L05/08 | Durum süzgeci | YOK | Hareketler ve kullanım denemeleri, hesap ve şube yetkisi | Sadakat · Uç, Web |
| X-L05/09 | Beklemede | YOK | Hareketler ve kullanım denemeleri, hesap ve şube yetkisi | Sadakat · Uç, Web |
| X-L05/10 | Reddedildi | YOK | Hareketler ve kullanım denemeleri, hesap ve şube yetkisi | Sadakat · Uç, Web |
| X-L05/11 | Müşteri adıyla ara | YOK | Hareketler ve kullanım denemeleri, hesap ve şube yetkisi | Sadakat · Uç, Web |
| X-L05/12 | Telefonla ara | YOK | Hareketler ve kullanım denemeleri, hesap ve şube yetkisi | Sadakat · Uç, Web |
| X-L06/09 | İzinli e-posta ara | YOK | İzin kaydıyla eşleşen cari adresi, üç durumlu seçim | Sadakat, İzin · Birim, Uç, Web |
| X-L06/10 | E-posta doğrulaması süz | YOK | İzin kaydıyla eşleşen cari adresi, üç durumlu seçim | Sadakat, İzin · Birim, Uç, Web |
| X-L06/11 | Kampanya izni süz | YOK | İzin kaydıyla eşleşen cari adresi, üç durumlu seçim | Sadakat, İzin · Birim, Uç, Web |
| X-L06/12 | E-posta sütunu | YOK | İzin kaydıyla eşleşen cari adresi, üç durumlu seçim | Sadakat, İzin · Birim, Uç, Web |
| X-L06/13 | İzin sütunu | YOK | İzin kaydıyla eşleşen cari adresi, üç durumlu seçim | Sadakat, İzin · Birim, Uç, Web |
| X-R15/14 | İndirim sebebi | KISMEN | Satış, silinen kalem, atık ve taslak ayrı | Satış, Hesap · Birim, Uç, Web |
| X-R15/15 | Toplam | KISMEN | Satış, silinen kalem, atık ve taslak ayrı | Satış, Hesap · Birim, Uç, Web |
| X-R15/18 | İkram süz | KISMEN | Satış, silinen kalem, atık ve taslak ayrı | Satış, Hesap · Birim, Uç, Web |
| X-R15/19 | İndirim Yapıldı süz | KISMEN | Satış, silinen kalem, atık ve taslak ayrı | Satış, Hesap · Birim, Uç, Web |
| X-R15/20 | Silindi süz | KISMEN | Satış, silinen kalem, atık ve taslak ayrı | Satış, Hesap · Birim, Uç, Web |
| X-R15/21 | Atık süz | KISMEN | Satış, silinen kalem, atık ve taslak ayrı | Satış, Hesap · Birim, Uç, Web |
| X-R15/22 | Silen personel | KISMEN | Satış, silinen kalem, atık ve taslak ayrı | Satış, Hesap · Birim, Uç, Web |
| X-R16/09 | Günlük Rapor XLSX | KISMEN | Gün defterinden XLSX kısayolu | Satış · Web |
| X-R16/10 | Kalem Listesi XLSX | KISMEN | Gün defterinden XLSX kısayolu | Satış · Web |

## Fişle karşılaştırma ve varsayımlar

- Tutarlar kuruştur. Tamamlanmış satış eklenir, iade düşülür. Açık ve iptal fişler ayrı görünür. Fiş toplamında ciro dışı tutar korunur. Net ciroda bu tutar çıkarılır. Ödeme sütunları satış kaydındaki geçerli ödemeleri toplar. Başarısız, bekleyen ve silinen ödeme geçerli ödeme tablosuna girmez. Fiş ile ödeme farkı ayrıca görünür.
- Örnek uç testinde 18,00 TL kalem ve 0,31 TL servis toplamı 18,31 TL’dir. Aynı sayı 15,29 TL bilinen matrah, 1,02 TL vergi ve 2,00 TL oranı bilinmeyen kalemden oluşur. 3,00 TL ikram ve 24,00 TL atık satış tutarını artırmaz. Ödeme kırılımında 16,31 TL salon ve 2,00 TL paket aynı toplamı verir.
- Vergi, KDV dahil kalemden en yakın kuruşa yuvarlanan matrah çıkarılarak bulunur. Fiş vergisi varsa servis tutarı oran gruplarına tutar ağırlığıyla dağıtılır. Vergi ve satır toplamı farklıysa fark ayrıca yazılır. Fişte vergi yoksa kalemlere dağılmayan servis ayrı görünür. Oranı bilinmeyen tutar sıfır oran sayılmaz.
- Ürün tablosu kalem cirosunu gösterir. Süzgeç, ciro dışı, servis ve kalan fark satırları fişe kadar izlenebilir. İkram adedi satış sayısına dahildir. Atık, iptal ve taslak adetleri ayrıdır. Atık tutarı satış fiyatıdır. Maliyet kaynağı stoktur. Çalışan satışını dışlama, başarılı personel puanı ödemesi içeren fişin tamamını dışlar.
- Masaya eklenmedi seçimi, gönderilmeden silinen taslak veya gönderilmediği kesin olan silinmiş satırdır. Onaylandı, satışa yazılmış kalem veya silinmeden önce gönderildiği kaydedilmiş satırdır. Gönderim bilgisi eksik silinmiş satır iki gruba da girmez. Taşınan satırlar eski masada yeniden sayılmaz. Yalnız satış kaydına bağlı taslaklar izlenebilir.
- İndirim sayısı POS kaydındaki kalem ve adisyon indirimi ile uygulanan adisyon promosyonunu sayar. Ayrıntı vermeyen dış kasada adlandırılmış fiş indirimi bir uygulama, aksi halde indirimli kalem sayısı, en az bir, kabul edilir. İndirim satırı aynı grubun fiş kalemlerine iner.
- Adisyon ve ürün sadakati için iş günü esas alınır. Aynı adisyonda iki kullanım fiş tutarını iki kez toplamaz. Kısmi iade sonrası net indirim kuruş kaybetmeden paylaştırılır. Personel puanı harcaması kendi işlem tarihinde listelenir, satış bağlantısı varsa fişe iner. Hareket zamanı ve iş günü gece kapanışında farklı olabilir.
- Ödeme kaynağı ile ödeme yöntemi ayrı tutulur. Paket teslimatının platformu varsa önceliklidir. Yoksa kanal kullanılır. Masasız sekmesi gel-al, paket ve masa bilgisi olmayan kayıtları kapsar. Yoğun saat ciroya göredir. Yedi günlük ürün görünümünün sınırı yedidir, genel günlük karşılaştırma 92 güne kadar açıktır.
- Y-6…9 için panelde `OverviewPage.tsx:134,141` ve `pano/PanoSection.tsx:494` zaten birlikte çalışıyor. Uzun açık ve ikram uyarıları `pos/drawer/report.ts:206–210` ve `overview/attention-extras.service.ts` üzerinden gelir. Tekil açık masa sayısı masaya bağlı olmayan adisyonları dışlar. Takipsiz ürün, o gün reçetesiz ya da takip dışı satılan tekil ürünlerdir. Reçetesiz satır sayısı ve stok bağlantısı korunur. Bileşen testi `pages/pos/drawer/Drawer.test.tsx` içindedir.

## Yetki ve sonraki aşamalar

Raporlar hesap ve yetkili şube sınırında çalışır. Sadakat hareketleri için satış ve sadakat yönetim yetkileri aynı şubede kesişmelidir. Şubesiz hareketleri yalnız işletme geneli yetkilisi görür. Sadakat kartları işletme düzeyinde sadakat yönetimi gerektirir. Dar şube kapsamında yalnız o kapsamda hareketi olan kartlar gelir. Telefon araması ham telefonu sonuçta göstermez.

1900 göçü üye başına bir izin durumu tutar. Hesap ve üyeyi birlikte bağlayan yabancı anahtar, zorunlu satır yalıtımı ve uygulama hesap süzgeci vardır. E-posta kopyalanmaz. İzin kaynağı `pos_loyalty_email_consents` tablosuna `account_id`, `member_id`, `email_digest`, `verified_at`, `campaign_allowed`, `recorded_at` alanlarıyla güncel durumu yazmalıdır. Özet, PostgreSQL’de `encode(sha256(convert_to(lower(btrim(email)), 'UTF8')), 'hex')` ifadesiyle hesaplanır. Adres değişirse eski durum eşleşmez. E-posta yalnız bağlı müşteri carisi etkin, adres doğrulanmış ve kampanya izni olumluysa aranabilir ve gösterilir. Eksik durumda “Bilgi yok” görünür. Üyelik açık rızasından kampanya izni türetilmez.

## Kardo’ya göre fazlamız

Fişle karşılaştırma bölümünde süzgeçten gizlenen tutar, servis ve açıklanamayan fark izlenebilir. İlk sadakat indirimi, iade ve net indirim ayrı incelenebilir. Aynı görünümden fişe gidilir. Gün defterinden aynı şube ve dönem korunarak açık adisyonlara ve iki Excel dosyasına ulaşılır. Karşılaştırma grafikleri SVG olarak iner. Ciro kaydı olmayan dönemde grafik gelir çizgisini keser.

## Yönetici için doğrulama

İlk tip denetiminde bu çalışma klasöründe derleyici yoktu. Kilitli bağımlılıklar yalnız yerel npm önbelleğinden `npm ci --offline --ignore-scripts --no-audit --no-fund --no-update-notifier` ile kuruldu. Prisma istemcisi yerel motorlarla `npm run prisma:generate -w apps/api` kullanılarak üretildi. Paket bildirimi ve kilit değişmedi.

```sh
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/sales/receipt-integrity.spec.ts src/sales/sales-depth.spec.ts src/pos/pricing.spec.ts src/pos/drawer/report.spec.ts src/db/tenant-filter.spec.ts)
(cd apps/web && npm_config_offline=true npx vitest run src/pages/panel/sales-reports src/pages/panel/pos/posPayments.test.tsx src/pages/panel/receipts.test.tsx src/pages/panel/overview.test.tsx src/pages/panel/finance/finance.test.tsx src/pages/pos/drawer/Drawer.test.tsx)
NODE_OPTIONS=--max-old-space-size=6144 npm run typecheck
git diff --check
```

Son koşuda API ve web tip denetimleri geçti. Beş API dosyasında 36 birim testi, sekiz web dosyasında 134 test geçti. `git diff --check` temiz. XLSX uç testleri dosyanın ilk iki baytını da denetler.

Yönetici ayrı test veritabanında, `TEST_ADMIN_URL` tanımlı ortamda şu komutla yeni uç testini ve ilişkili paketleri çalıştırabilir.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-report-integrity.e2e-spec.ts test/sales-depth.e2e-spec.ts test/pos-payment-reports.e2e-spec.ts test/pos-loyalty-pay.e2e-spec.ts test/pos-staff-points.e2e-spec.ts test/pos-catalog.e2e-spec.ts)
```

### Birleştirme denetimi

Kasa farkı ve sadakat izni ayrı modeller olarak korundu. Ödemelerde çevrimdışı ve kart eşleme süzgeçleri XLSX dosyasına da uygulanır. Sekme değişiminde rapora özgü süzgeçler temizlenir. Gün defteri ve ödeme toplamları aynı yöntem listesini kullanır. Açık masalarda ürün sayısı görünür, kapanış ve süre boş kalır.

Eski fişlerde ad veya sebep yoksa kalem indirimlerinin toplamı fiş indirimiyle eşleştiğinde kalem bilgisi kullanılır. Ad yine bulunamazsa “Manuel İndirim” yazılır. Kalemlere geçiş aynı kuralla ve aynı hesap sınırında yapılır. Çoklu seçimde son ürün veya kategori kaldırıldığında adet ölçüsü geçersiz kalıyorsa tutara dönülür.

Yerel Prisma istemcisi birleşik şemayla yeniden üretildi. Şema doğrulaması, API ve web tür denetimleri, 10 dosyada 102 birim testi ve 21 dosyada 293 web testi geçti. Çevrimdışı kuyruk ve son nakit tahsilatın para üstü aynı koşuda sınandı. Web koşusunda React `act` ve finans formunda `BANK_TRANSFER` seçenek uyarıları görüldü.

```sh
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/sales/receipt-integrity.spec.ts src/sales/sales-depth.spec.ts src/sales/sales.spec.ts src/pos/drawer/report.spec.ts src/pos/offline.spec.ts src/pos/tickets-payment.spec.ts src/db/tenant-filter.spec.ts src/pos/pos5-registration.spec.ts src/pos/pricing.spec.ts src/pos/pos.dto.spec.ts)
(cd apps/web && npm_config_offline=true npx vitest run src/pages/panel/sales-reports/ src/pages/panel/pos/posPayments.test.tsx src/pages/panel/receipts.test.tsx src/lib/salesReportsQty.test.ts src/pages/pos/offline/ src/pages/pos/PosOffline.test.tsx src/pages/pos/PosOfflinePayment.test.tsx src/pages/pos/payment/ src/pages/pos/PosScreen.test.tsx src/pages/pos/drawer/Drawer.test.tsx src/pages/panel/overview.test.tsx src/pages/panel/finance/finance.test.tsx --maxWorkers=3 --reporter=dot)
NODE_OPTIONS=--max-old-space-size=6144 npm_config_offline=true npm run typecheck
git diff --check HEAD
```

Birleştirmeye özel uç testleri için ayrı PostgreSQL test ortamında `TEST_ADMIN_URL` tanımlanır. Test hazırlığı `isletme_test` veritabanını yeniden kurar.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/{pos-report-integrity,sales-depth,pos-payment-reports,pos-offline-payment,pos-offline-replay,rls-coverage}.e2e-spec.ts)
```

### Test sitesinde

1. Test hesabında POS ve sadakati aç. İki şube ve ayrı bir ikinci hesap kullan. İş günü kapanışına yakın iki oranlı, servisli, ikramlı bir fiş hazırla. Aynı gün bir paket satışı, açık adisyon, atık ve gönderilmeden silinen taslak ekle.
2. Fişler sayfasında Tümü, Açık, Kapalı seçeneklerini ve saatleri kontrol et. Gün defterinde 92 gün seç, 93 günün reddedildiğini dene. Gün ayrıntısında matrahı, vergiyi ve ayrı tutarları fişlerle topla. Açık adisyon ve XLSX kısayollarının seçili şubeyi koruduğunu doğrula.
3. Satış sayılarında POS, Paket, platform, personel ve silinmiş ürünleri değiştir. Kalem dökümünde Silindi, Atık, Masaya eklenmedi ve Onaylandı seçeneklerini birlikte dene. Taslağın cirosu sıfır olmalı. İndirimden kalemlere ve fişe git.
4. Ödeme raporlarında personel puanı ile müşteri sadakatini ayrı aç. Tek fişte iki kullanım ve kısmi iade dene. Net indirimi ürün dökümüyle karşılaştır. Bekleyen ve reddedilen hareketlerin bakiyeyi değiştirmediğini denetle. Dosyaları elektronik tablo uygulamasında aç.
5. İzin durumu örnekleriyle kartlarda arama yap. İzni olmayan adres bulunmamalı. Cari e-posta değişince önceki doğrulama görünmemeli. Ayrı hesapla ilk işletmenin kimliğini veya şubesini kullanarak liste ve dosya alınamadığını kontrol et.
6. Zaman kırılımında ürün, kategori ve ödeme serilerini, 7 günlük tabloyu, çizgi ve çubuk grafiği, SVG indirmeyi dene. Günler yan yana seçimlerini temizle. Masalarda bölüm cirolarını, personelde yüzdeleri, kuverde çift ekseni ve finans raporunda dört dönemi kontrol et. Ana sayfada masa, takipsiz ürün ve yoğun saati karşılaştır.

## Değişen dosyalar

- `apps/api/prisma/migrations/20270301001900_pos_rapor_sadakat_izin/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/db/tenant-filter.ts`
- `apps/api/src/pos/drawer/report.ts`
- `apps/api/src/pos/panel-tickets.controller.ts`
- `apps/api/src/pos/payment-reports.service.ts`
- `apps/api/src/pos/pos5-extras.dto.ts`
- `apps/api/src/pos/pos5-reports.service.ts`
- `apps/api/src/pos/staff-points.controller.ts`
- `apps/api/src/sales/dto.ts`
- `apps/api/src/sales/receipt-integrity.spec.ts`
- `apps/api/src/sales/receipt-integrity.ts`
- `apps/api/src/sales/sales-depth.service.ts`
- `apps/api/test/pos-report-integrity.e2e-spec.ts`
- `apps/api/test/sales-depth.e2e-spec.ts`
- `apps/web/src/lib/posPayments.ts`
- `apps/web/src/lib/salesReports.ts`
- `apps/web/src/pages/panel/DailyOverview.tsx`
- `apps/web/src/pages/panel/ReceiptsPage.tsx`
- `apps/web/src/pages/panel/finance/FinanceReportsPage.tsx`
- `apps/web/src/pages/panel/finance/finance.test.tsx`
- `apps/web/src/pages/panel/overview.test.tsx`
- `apps/web/src/pages/panel/pos/PosPaymentReportsPage.tsx`
- `apps/web/src/pages/panel/pos/posPayments.test.tsx`
- `apps/web/src/pages/panel/receipts.test.tsx`
- `apps/web/src/pages/panel/sales-reports/ReportComparison.tsx`
- `apps/web/src/pages/panel/sales-reports/SalesReportPage.tsx`
- `apps/web/src/pages/panel/sales-reports/reportIntegrity.test.tsx`
- `apps/web/src/pages/pos/drawer/Drawer.test.tsx`
- `apps/web/src/pages/pos/drawer/Panel.tsx`
- `apps/web/src/pages/pos/drawer/types.ts`
- `docs/pos-devir.md`
- `docs/pos-eksik-e14.md`

## Yapılmayanlar

- Veritabanı ve port gerektiren uç testleri ile göçün gerçek PostgreSQL üzerinde uygulanması yöneticiye bırakıldı. Test sitesine bağlanılmadı. Üstteki örneklerin canlı sonuçları doğrulanmadı.
- **Dış bağımlılık** — D·S3/21–23 için POS cihazı, QR ve TSM, X-R01/18–19 ve X-R12/08–10 için gerçek platform ve entegrasyon verisi üretilmedi. Raporlar mevcut kayıtları okur. Banka, SMS, bildirim ve gerçek ödeme akışlarına veya sahte sağlayıcılara dokunulmadı.
- **Dış bağımlılık** — X-L06/09–13 için rapor, süzgeçler ve izin okuma sözleşmesi hazır. Gerçek e-posta doğrulaması ve kampanya izni toplama kaynağı yok. İzin yazıcısı bağlanana kadar verisiz kartlarda adres gizli kalır. X-L05/09–10 yalnız kaydedilmiş bekleyen ve başarısız kullanımları gösterebilir. Yeni kullanım veya ret akışı kurulmadı.
- X-R15/23–25 için fişle hiç bağ kurmamış taslaklar ve geçmişi kaydedilmemiş mutfak işlemleri geriye dönük üretilemez. Terminal ve mutfak paketlerinde kalıcı kayıt gerekir.
- §2.12 dışındaki katalog ve barkod işlemleri (A·P-54/21–22, X-15/13), program yönetimi (X-L01/01), mobil yönetici ve misafir akışları (F·M-02, X-M01/20) ayrı paketlerdedir. Mobilde Y-6 özeti `apps/mobile/src/screens/manager/DrawerSummary.tsx:29` içinde zaten var. Mobil kanal ve uyarı arayüzleri değiştirilmedi.
- P3 takvim ayrıntıları X-R00/12–17 ve durum rozeti X-R08/27 istenen önceliklerin dışında kaldı. 53–56 paketlerinin dosyaları, ödeme yazma, mutfak, cihaz ve çevrimdışı satış akışları değiştirilmedi. Dağıtım ve Git kayıt işlemleri yapılmadı.
