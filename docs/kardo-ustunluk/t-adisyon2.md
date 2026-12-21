# İkinci tur: adisyon2

Kapsam: `denetim-b.md` 1. bölüm madde 17, 20, 22, 26. Dal `kardo/t-adisyon2` (taban `283ded41`). Göç aralığı 20270301127000–127999; kullanılan: `20270301127000_pos_ticket_reviews`. Kardo'ya bu turda girilmedi; kaynak denetim raporu ve harita uç adları.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Satılan Ürünler (`receipt_items[change_product]`) — madde 17 | Satılmış kalemin ürününü değiştirme | Yok; adisyon düzeltmede yalnız kalem kaldırma vardı | Kapandı. Düzeltme ekranında kalem satırına "Ürünü değiştir": ürün arama, önizleme (eski/yeni kalem tutarı, fark, adisyon toplamı öncesi/sonrası, alınan ödeme ve ödeme farkı, adisyonun açık kalıp kalmayacağı), "kalemin tutarını koru" seçeneği, zorunlu gerekçe. Fiyat satıştaki kurallarla (şube fiyatı, kanal fiyatı, zamanlı fiyat) çözülür. Stok: satış kaydı yeniden yazılır, fiş başına uzlaştırma eski reçeteyi geri alıp yenisini düşer (çift düşüm yok, testte doğrulandı). Kapalı adisyonda yeniden açma → değiştirme → kapatma zinciri; 14 gün düzeltme süresi ve kasa kapanışı kilidi geçerli. Ödenmiş/iade edilmiş adet, birim uyuşmazlığı, açık fiyatlı ürün, ödenenin altına düşen toplam reddedilir. Yetki: `POS_VOID` + `POS_PRICE_OVERRIDE`, toplam artıyorsa ayrıca `POS_PRICE_INCREASE`. Olay günlüğü `CHANGE_PRODUCT`, işlem kaydı `pos.line_product_changed`. Dosyalar: `api/src/pos/panel-tickets.service.ts`, `panel-tickets.controller.ts`, `api/src/audit/audit.ts`, `web/src/pages/panel/PosLineProductDialog.tsx`, `PosReceiptActions.tsx`, `web/src/lib/posPayments.ts` | Biz (önizleme, ödeme etkisi, stok uzlaştırma, kilitler) |
| Tutar Hatalı Adisyonlar — madde 20 | "Uzlaştırıldı" işareti | Yok; yalnız listeleme | Kapandı. Yeni tablo `pos_ticket_reviews` (RLS + FORCE + `tenant_isolation`, `tenant-filter.ts` kaydı). Satıra "İncelendi" ya da "Uzlaştırıldı" işareti ve not (uzlaştırmada not zorunlu); kim/ne zaman. İşaret anındaki toplam ve ödenen saklanır: tutar sonradan değişirse işaret geçersiz sayılır, adisyon yeniden "bekleyen" olur ve satırda "tutar değişti" uyarısı çıkar. Süzgeç: Bekleyenler (varsayılan, işaretliler gizli) / İşaretliler / Hepsi, adreste (`isaret`). Özet: bekleyen, incelendi, uzlaştırıldı, işaretten sonra tutarı değişen. İşareti kaldırma. CSV/XLSX'te işaret, not, işaretleyen sütunları. Yetki: şubede `FINANCE_MANAGE` ya da `POS_APPROVE` (yalnız görme yetkisi işaretleyemez). İşlem kaydı `pos.mismatch_reviewed`, `pos.mismatch_review_cleared`. Dosyalar: `api/prisma/migrations/20270301127000_pos_ticket_reviews`, `schema.prisma`, `api/src/db/tenant-filter.ts`, `api/src/pos/payment-reports.service.ts`, `panel-tickets.controller.ts`, `web/src/pages/panel/pos/PosPaymentReportsPage.tsx`, `web/src/lib/posPayments.ts` | Biz (bayat işaret tespiti, iki aşama, not, denetim kaydı) |
| Hesaplar — madde 22 | PDF dışa aktarma | Yalnız XLSX ve CSV | Kapandı. `format=pdf` (yalnız günlük hesap): yatay A4, dönem özeti (adisyon, satış, tahsilat, ortalama adisyon, KDV, ödenmez, iade, iptal+atık), gün satırları, yöntem sütunları (çoksa ilk beşi ayrı + "Diğer"; ödenmez her zaman ayrı), toplam satırı, yöntem payı tablosu, açık adisyon uyarısı. Mevcut PDF altyapısı (Inter, Türkçe harfler). Dışa aktarma kaydı `report.exported` (`format: pdf`). Sayfada "PDF indir". Dosyalar: `api/src/pos/daily-methods-pdf.ts`, `payment-reports.service.ts`, `panel-tickets.controller.ts`, `PosPaymentReportsPage.tsx` | Biz (PDF + XLSX + CSV, özet ve yöntem payı) |
| Genel (dar ekran) — madde 26 | Dar ekranda tablolar kart listesine dönüyor | Tablolar yatay kayıyordu | Kapandı. Ortak `web/src/components/ResponsiveTable.tsx`: geniş ekranda mevcut tablo aynen; `sm` altında her satır kart (başlık, öne çıkan tutar, durum rozeti, etiket:değer alanları, satır eylemleri, seçme kutusu, kritik kenar rengi), `role="list"/"listitem"`, kartta sıralama seçimi (`CardSortControl`). Uygulanan listeler: faturalar, giderler, cariler, diğer ödemeler, stok durumu, stok ürünleri, hareketler (ürün ayrıntısındaki sekme dahil), girişler, zayi, transferler (gruplu görünüm dahil) | Biz (sıralama kartta da var, eylemler ve seçim korunuyor) |

## Yapılmayanlar

- Madde 17: dört göz (ikinci kişi onayı) bağlanmadı; panel düzeltmelerinde kodda dört göz deseni yok (yalnız stok partilerinde). Daha sıkı izin birleşimi (`POS_VOID` + `POS_PRICE_OVERRIDE` [+ `POS_PRICE_INCREASE`]) ile korunuyor.
- Madde 17: değişim mutfağa yeniden fiş göndermez ve "tükendi" sayaçlarına dokunmaz (muhasebe düzeltmesidir; kalem geri almada da böyle). Boy/menü seçimi isteyen ürüne panelden geçilemez (listede pasif). Ürün bazlı ödeme alınmış kalemde önce o ödeme silinmeli.
- Madde 17: işlem kaydı değişim zinciri bittikten sonra ayrı veritabanı işleminde yazılır (olay günlüğü zincirin içinde).
- Madde 22: PDF yalnız günlük hesap tablosu için (istenen bu); diğer ödeme raporlarında PDF yok (XLSX/CSV var).
- Madde 26: görev dışı kalan muhasebe/stok tabloları (sabit maliyetler, KDV raporları, e-belge, sayımlar, partiler, reçeteler, tanımlar, ayrıntı pencerelerindeki satır tabloları) bu turda karta çevrilmedi; aynı bileşenle birkaç satırda geçilebilir.

## Sınama

Hepsi `agir.sh` sırasıyla, Node 22.

- API tip denetimi `npx tsc --noEmit -p tsconfig.json`: temiz (çıkış 0).
- Web tip denetimi `npx tsc --noEmit -p tsconfig.json`: temiz (çıkış 0).
- API birim: `jest --selectProjects unit --runTestsByPath src/pos/daily-methods-pdf.spec.ts`: 4/4 geçti.
- API DB (PG_PORT 54428): `test/pos-mismatch-review.e2e-spec.ts`: 4/4 geçti (işaretleme ve süzgeçler, bayat işaret, kaldırma/yetki/kiracı yalıtımı/denetim kaydı, günlük hesap PDF).
- API DB son koşu (lider, hepsi birlikte): `pos-mismatch-review`, `pos-payment-reports`, `pos-panel-change-product`, `pos-panel-tickets` e2e: 4 dosya, 26/26 geçti.
- API DB: `test/rls-coverage.e2e-spec.ts`: 1 test kaldı — eksik modeller `PosPriceVersion`, `PosPriceVersionItem`, `AiOwnKey`, `ShiftDraft`. Bunlar taban dalda (`283ded41`) zaten `tenant-filter.ts`'te yok; bu dalın modeli `PosTicketReview` kapsamda. Ortak dalda düzeltilmeli.
- Web vitest son koşu (lider): `src/pages/panel/pos` klasörü, `PosLineProductDialog.test.tsx`, `receipts.test.tsx`, `ReceiptTour.test.tsx`, `finance` ve `stock` klasörleri, `responsiveTable.test.tsx`: 66 dosya, 680 testten 675 geçti, 5 kaldı. Kalan 5 test (`PosPanelMenu`, `pos6`, `posPanel`, `posSalonExtras`: menü öğe sayısı ve tükenen ürünler sayfası) bu dalın dokunmadığı dosyalarda; taban commit `283ded41`'in ayrı kopyasında aynı 4 dosya koşturuldu, aynı 5 test orada da kalıyor. Bu daldan kaynaklanmıyor; ortak dalda düzeltilmeli.
- Ayrıca: `mismatchReview.test.tsx` 5/5, `adisyonReports.test.tsx` 5/5 (tek başına koşu).

## Bizde zaten daha iyi olanlar

- Tutar hatalı raporunda fazla/eksik ayrımı, yok sayılan fark eşiği ve adisyonun bütün ödemeleri (silinenler dahil) satırda.
- Günlük hesapta hücreden o günün o yönteme süzülmüş ödemelerine iniş; ödenmezin tahsilattan ayrı tutulması.
- Adisyon düzeltmede kalem kaldırma/geri alma, kasa kapanışı kilidi ve düzeltme süresi.
