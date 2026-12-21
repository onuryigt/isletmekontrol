# Kardo üstünlük turu: adisyon (adisyonlar, kasa, cari)

İnceleme Kardo'da salt okunur yapıldı. Ekleme pencereleri yalnız alanları görmek için açıldı ve İptal ya da Esc ile kapatıldı. Hiçbir dışa aktarma ve kaydet düğmesine basılmadı. Kişisel veya ticari veri not edilmedi.

Bir not: inceleme sırasında Adisyonlar ve Tutar Hatalı Adisyonlar listelerinde tarih süzgecinden "Tüm zamanlar" seçildi. Bu, hiçbir şey kaydetmeyen bir liste süzgeci. Koordinatörün sonradan duyurduğu kurala göre açılır liste seçeneklerine de tıklanmaması gerekiyordu. Bundan sonra Kardo'da hiçbir seçenek seçilmedi.

## Karşılaştırma

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Hesaplar (`/accounting/daily-summary`) | Gün × ödeme yöntemi tablosu; KDV, KDV hariç, silinen ve atık tutarları; alt toplamda yöntem payı; hücreye dokununca o günün ödemeleri açılıyor; Excel ve PDF | Gün sonu ve finans raporlarında toplamlar vardı, yöntem sütunlu günlük tablo ve hücreden ödemelere iniş yoktu | "Günlük hesap" sekmesi. Sütunlar: adisyon sayısı, satış, dönemin her ödeme yöntemi (iadeler düşülmüş), tahsilat (ödenmez hariç), KDV, KDV hariç, indirim, ikram, servis, iade, iptal edilen kalem, atık. Toplam satırında yöntem payı, sabit gün sütunu, açık adisyon uyarısı. Hücreden o gün ve o yöntemle süzülmüş Ödemeler listesi açılıyor. XLSX ve CSV. (`apps/api/src/pos/payment-reports.service.ts` `dailyMethods`, `apps/web/src/pages/panel/pos/PosPaymentReportsPage.tsx` `DailyMethodsTable`) | Biz: ikram, indirim, servis ve iade sütunları ek; ödenmez tahsilattan ayrı. PDF yok, XLSX var |
| Satılan Ürünler (`/accounting/receipt-items`) | Kalem kalem liste. İkram, silindi, atık ve indirim için evet/hayır süzgeçleri; personel ve silen personel süzgeci; indirim sebebi; Excel | Kalem listesi yoktu; ürün raporları toplu (ürün bazında) idi | "Satılan ürünler" sekmesi. Süzgeçler: ikram, iptal, atık, indirim (evet/hayır), ekleyen ve silen personel, ürün adı ya da kod araması. Satırda masa, seçenekler, birim fiyat, tutar, kalem indirimi (adisyonun fiyatlamasıyla fişle aynı kuruş), net, durum rozeti, sebep, not, ekleyen, silen ve silinme saati. Özette ikram, iptal ve atık adet ile tutar. Sunucu tarafında sayfalı, CSV ve XLSX. Mutfağa gönderilmeden silinen taslak kalemler satış sayılmıyor. (`payment-reports.service.ts` `soldLines`, `PosPaymentReportsPage.tsx`) | Biz: net ve kalem indirimi, seçenekler, durum sebebi, taslakların ayrılması |
| Tutar Hatalı Adisyonlar (`/accounting/receipt-amount-mismatches`) | Ayrı sayfa: 0,20 TL eşiği, fazla ya da eksik ödenmiş türü, adisyonun ödemeleri | API'de `mismatch-count` vardı (her kuruşu yakalıyor), web'de yalnız kasa merkezinde sayaç olarak görünüyordu; liste, tür ve ödemeler yoktu | Rapor zenginleştirildi ve "Tutar hatalı" sekmesi açıldı. Fazla ya da eksik türü ve süzgeci. Yok sayılan fark seçimi: her kuruş, 0,20 TL, 1 TL, 10 TL. Satırda masa, kapanış ve kapatan, indirim ve adisyonun bütün ödemeleri durumlarıyla (silinenler üstü çizili). Özette fazla ve eksik adisyon sayısı ile tutar, denetlenen adisyon sayısı. CSV ve XLSX. (`payment-reports.service.ts` `mismatch`, `PosPaymentReportsPage.tsx`) | Biz: eşik seçilebilir (varsayılan her kuruş), denetlenen sayısı görünür. Kardo'daki "uzlaştırıldı" işaretleme yok (aşağıda) |
| Kasa Kapanışları (`/accounting/register-closings`) | Kapanışta "Paket Servis (sistem)" bilgi bölümü (platform siparişleri, kasa toplamına katılmaz) | Küpür sayımı, açılış, devreden kasa, kasadan ödenen giderler, mutabakat ve fark, onay, yeniden açma, eksik gün, kör sayım bağlantısı ve yazdırma vardı. Paket servis bölümü yoktu | Kapanış formuna "Paket servis (sistem)" bölümü eklendi. Kanal kanal sipariş sayısı ve toplam, çevrim içi ödenen (kasaya girmeyen) tutar ayrı satırda. Yalnız sistem tutarını gören yöneticiye gösteriliyor; kör sayım yapan kapanışçıya gösterilmiyor. (`apps/api/src/finance/closings.service.ts` `deliveryChannels`, `apps/web/src/pages/panel/finance/ClosingFormDialog.tsx`, `apps/web/src/lib/finance.ts`) | Biz (kapanışın geri kalanında zaten öndeydik) |
| Adisyonlar (`/accounting/receipts`) ve ayrıntı | Açan ve kapatan personel, kalem ve ödeme kaldırma, panelden ödeme ekleme, adisyonu kapatma, 14 gün sınırı, loyalty adisyonu süzgeci | Hepsi vardı: adisyon düzeltme (kalem kaldırma ve geri alma, ödeme silme, ödeme ekleme, kapatma, yeniden açma), 14 günlük düzeltme penceresi, olay günlüğü, tekrar yazdırma, şüpheli işlem inceleme, fiş no araması; sadakat adisyonları ayrı sekmede | Dokunulmadı | Biz |
| Ödemeler (`/accounting/transactions`) | Kart işlem alanları (Uniq ID, Batch No, Stan, BKM ID); kaynak, durum, silinmiş, banka süzgeçleri; XLSX | Durum, yöntem, banka, kaynak, silinmiş, çevrim dışı, kart eşleme süzgeçleri; yetki kodu, referans, kart son 4, hata ve silme sebebi; XLSX ve CSV vardı | Dokunulmadı; günlük hesaptan buraya iniş eklendi | Eşit / biz. Batch, Stan ve BKM alanları banka POS bağlantısından gelir (aşağıda) |
| Ürün KDV Oranları (`/accounting/product-pos-types`) | KDV grubu: ad, oran, yazar kasa sırası | `PosTaxGroup` ve yazar kasa departmanı (`fiscalDepartment`) var; KDV raporları sayfası var | Dokunulmadı | Eşit |
| Diğer Ödemeler (`/accounting/other-payments`) | Yalnız özet kartları (nakit, kart, havale), süzgeç | Liste, ekleme ve özet olan ayrı sayfa | Dokunulmadı | Biz |
| Adisyon Raporları (`/accounting/reports`) | Günlük özet tablosu ve iki XLSX | Satış raporları merkezi, iş günü kuralı, karşılaştırma ve takvim; yukarıdaki günlük hesap | Günlük hesap ile karşılandı | Biz |
| Cari Hesap / Müşteriler (`/customers`) | Negatif bakiye izni, silme yerine arşivleme, yöntem kırılım kartı; tahsilatta indirim oranı ile tahsil edilecek tutar birbirini hesaplıyor | Cari kartta eksiye izin ve kredi limiti, vade ve gecikme, arşivleme, cari ekstre (devreden ve yürüyen bakiye), satış ekranı cari hesabı, cari bakiyeleri raporu vardı. İndirimli tahsilat yoktu | Yapılmadı (aşağıda) | Kardo: indirimli tahsilatta. Geri kalanında biz |
| Genel | Süzgeçler adreste; iş günü 05:00'te bölünüyor; dar ekranda kart listesi | Süzgeçler adreste; iş günü kuralı ayarlanabilir (`satis-raporlari/is-gunu`) | Yeni sekmelerin bütün süzgeçleri adrese yazılıyor; sekme değişince temizleniyor. Tablolar dar ekranda yatay kayıyor; günlük hesapta gün sütunu sabit | Eşit / biz. Kart görünümü yok, tablolar kayıyor |

## Yapılmayanlar

- **Cari tahsilatta indirim oranı ↔ tahsil edilecek tutar.** "Tahsilat ekle" düğmesi fatura ekibinin belge penceresini (`InvoiceFormDialog`) açıyor. İndirimli tahsilat, borcu kapatan tutarla kasaya giren tutar arasındaki farkı iskonto olarak deftere yazmayı gerektiriyor. Bu muhasebe tasarımı fatura ekibinin alanına giriyor ve aynı dosyada çakışma doğurur. Fatura ekibiyle birlikte ele alınmalı.
- **Tutar hatalı adisyonda "uzlaştırıldı" işareti.** Yeni bir tablo ve göç gerektiriyor; bu turda göç açmadım. Liste ve fark açıkça görünüyor, düzeltme adisyon düzeltme ekranından yapılıyor.
- **Ödemelerde Batch No, Stan, BKM ID.** Bu alanlar banka POS entegrasyonundan gelir. Dış hesap gerektiği için yapılmadı. Bizde yetki kodu, referans ve kart son 4 hane alanları var.
- **Günlük hesabı PDF olarak dışa aktarma.** XLSX ve CSV var; PDF eklenmedi.
- **Dar ekranda kart görünümü.** Tablolar yatay kayıyor ve gün sütunu sabit. Kardo'daki gibi kartlara dönmüyor.
- **Rehber düğmesi.** Kabuk ekibinin alanı.

## Sınama

Komutların hepsi `agir.sh` kuyruğundan, Node 22 ile koşuldu.

- `apps/api`: `npx tsc --noEmit -p tsconfig.json` temiz.
- `apps/web`: `npx tsc --noEmit -p tsconfig.json` temiz.
- Veritabanlı test (PG_PORT=54407):
  - `test/pos-adisyon-reports.e2e-spec.ts`: yeni dosya, 5 test.
  - `test/pos-payment-reports.e2e-spec.ts`: mevcut 7 test.
  - Kapsadıkları: satılan ürünler, günlük hesap, tutar hatalı ve kasa kapanışının paket servis bölümü; yetki ve modül kapısı.
  - Sonuç: 12 test, 12 geçti.
- `vitest run`:
  - `src/pages/panel/pos/adisyonReports.test.tsx` (yeni, 5): geçti.
  - `src/pages/panel/pos/posPayments.test.tsx` (15): geçti.
  - `reportIntegrity.test.tsx`, `posG5.test.tsx`, `posPanel.test.tsx`, `posHub.test.tsx` (76): geçti.
  - `src/pages/panel/finance/closingDeliveries.test.tsx` (yeni, 2): geçti.
  - `finance.test.tsx` ve `Drawer.test.tsx` (33): geçti.

## Bizde zaten daha iyi olanlar

- **Adisyon düzeltme:** olay günlüğü, tekrar yazdırma, yeniden açma ve iptal edilen kalemi geri alma var.
- **Şüpheli işlem:** kuralları ve inceleme akışı var (sonradan iptal, yüksek indirim, iade).
- **Kasa kapanışı:** kör sayım bağlantısı, devreden kasa, eksik gün izleme, onay ve yeniden açma, gönderildikten sonra satış verisi değişirse uyarı, kapanış yazdırma var.
- **Ödemeler:** çevrim dışı alınan ödeme işareti, kart "sonra eşle", kasa farkı, bahşiş dağıtımı, iade ve ödenmez raporları var.
- **Cari:** ekstre, vade ve gecikme, kredi limiti var.
- **İş günü:** başlangıç saati ayarlanabiliyor.
